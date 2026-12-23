//! What runs in front of a terminal on Windows, which has no foreground process group to ask for:
//! from the shell down, the newest console program each shell started, until one that isn't a
//! shell. A shell with nothing under it is at its prompt.
use std::ffi::OsString;
use std::io::{Read, Seek, SeekFrom};
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use windows_sys::Wdk::System::Threading::{NtQueryInformationProcess, ProcessCommandLineInformation};
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE, UNICODE_STRING};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
};

const SHELLS: [&str; 8] = ["cmd.exe", "powershell.exe", "pwsh.exe", "bash.exe", "sh.exe", "zsh.exe", "fish.exe", "nu.exe"];
/// Shells inside shells looked through at most.
const DEPTH: usize = 8;

struct Entry {
    pid: u32,
    parent: u32,
    name: String,
}

/// Closed when dropped.
struct Handle(HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: a handle this module opened, closed once.
        unsafe { CloseHandle(self.0) };
    }
}

fn text(wide: &[u16]) -> String {
    let end = wide.iter().position(|&c| c == 0).unwrap_or(wide.len());
    OsString::from_wide(&wide[..end]).to_string_lossy().into_owned()
}

fn processes() -> Vec<Entry> {
    let mut list = Vec::new();
    // SAFETY: the entry is a plain struct with its size set, as the calls ask for.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return list;
        }
        let snapshot = Handle(snapshot);
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot.0, &mut e);
        while more != 0 {
            list.push(Entry { pid: e.th32ProcessID, parent: e.th32ParentProcessID, name: text(&e.szExeFile) });
            more = Process32NextW(snapshot.0, &mut e);
        }
    }
    list
}

fn open(pid: u32) -> Option<Handle> {
    // SAFETY: no pointers; null is checked.
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    (!h.is_null()).then_some(Handle(h))
}

/// When it started, in 100 ns steps.
fn started(process: &Handle) -> Option<u64> {
    let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
    // SAFETY: four valid places to write to.
    let ok = unsafe { GetProcessTimes(process.0, &mut created, &mut exited, &mut kernel, &mut user) };
    (ok != 0).then_some((created.dwHighDateTime as u64) << 32 | created.dwLowDateTime as u64)
}

fn command_line(process: &Handle) -> Option<String> {
    // A UNICODE_STRING and the text it points to, both in this buffer (u64: aligned for the pointer).
    // A command line has at most 32767 characters.
    let mut buffer = vec![0u64; 8 * 1024 + 8];
    let mut used = 0u32;
    // SAFETY: the size given is the buffer's; on success it holds a UNICODE_STRING whose text lies
    // in the same buffer, which is alive until the text is copied.
    unsafe {
        let status = NtQueryInformationProcess(
            process.0,
            ProcessCommandLineInformation,
            buffer.as_mut_ptr().cast(),
            size_of_val(buffer.as_slice()) as u32,
            &mut used,
        );
        if status < 0 {
            return None;
        }
        let s = &*buffer.as_ptr().cast::<UNICODE_STRING>();
        if s.Buffer.is_null() {
            return None;
        }
        let line = text(std::slice::from_raw_parts(s.Buffer, s.Length as usize / 2));
        (!line.trim().is_empty()).then(|| line.trim().to_string())
    }
}

/// A window program (Notepad, an editor): the shell doesn't wait for it, so it isn't in front.
/// Read from the program file's header; a file that can't be read counts as a console program.
fn has_window(process: &Handle) -> bool {
    let mut path = vec![0u16; 32 * 1024];
    let mut len = path.len() as u32;
    // SAFETY: `len` is the buffer's length in characters.
    if unsafe { QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut len) } == 0 {
        return false;
    }
    subsystem(PathBuf::from(OsString::from_wide(&path[..len as usize]))) == Some(2)
}

/// The PE header's Subsystem: 2 for a window program, 3 for a console one.
fn subsystem(program: PathBuf) -> Option<u16> {
    let mut f = std::fs::File::open(program).ok()?;
    let mut at = [0u8; 4];
    f.seek(SeekFrom::Start(0x3c)).ok()?;
    f.read_exact(&mut at).ok()?;
    // After the signature (4) and the file header (20), 68 bytes into the optional header.
    f.seek(SeekFrom::Start(u32::from_le_bytes(at) as u64 + 24 + 68)).ok()?;
    let mut value = [0u8; 2];
    f.read_exact(&mut value).ok()?;
    Some(u16::from_le_bytes(value))
}

/// The command line of the program in front in the terminal whose shell is `shell`.
pub fn command(shell: u32) -> Option<String> {
    let all = processes();
    let mut current = all.iter().find(|e| e.pid == shell)?;
    for _ in 0..DEPTH {
        if !SHELLS.contains(&current.name.to_ascii_lowercase().as_str()) {
            break;
        }
        // An id is used again after its process ends: a real child is younger than its parent.
        let since = open(current.pid).and_then(|h| started(&h)).unwrap_or(0);
        let child = all
            .iter()
            .filter(|e| e.parent == current.pid && e.pid != current.pid && !e.name.eq_ignore_ascii_case("conhost.exe"))
            .filter_map(|e| {
                let h = open(e.pid)?;
                let at = started(&h)?;
                (at >= since && !has_window(&h)).then_some((at, e))
            })
            .max_by_key(|(at, _)| *at);
        match child {
            Some((_, e)) => current = e,
            None => break,
        }
    }
    // One run as administrator doesn't show its command line: its name, then.
    Some(open(current.pid).and_then(|h| command_line(&h)).unwrap_or_else(|| current.name.clone()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    /// What is in front of `shell`, once `want` accepts it.
    fn wait_for(shell: u32, want: impl Fn(&str) -> bool) -> String {
        let until = Instant::now() + Duration::from_secs(20);
        loop {
            let line = command(shell).unwrap_or_default();
            if want(&line) || Instant::now() > until {
                return line;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    #[test]
    fn a_shell_at_its_prompt_and_with_a_program_in_front() {
        use std::io::Write;
        let mut shell = Command::new("cmd.exe").stdin(Stdio::piped()).stdout(Stdio::null()).spawn().unwrap();
        let mut input = shell.stdin.take().unwrap();
        let idle = wait_for(shell.id(), |l| l.to_lowercase().contains("cmd"));
        assert!(idle.to_lowercase().contains("cmd") && !idle.contains("ping"), "{idle}");
        // Through a shell in the shell.
        input.write_all(b"cmd /c \"ping -n 30 127.0.0.1\"\r\n").unwrap();
        let busy = wait_for(shell.id(), |l| l.to_lowercase().starts_with("ping"));
        // Ended by the program itself, as killing the shell would leave it running.
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &shell.id().to_string()]).output();
        let _ = shell.wait();
        assert!(busy.to_lowercase().starts_with("ping") && busy.contains("127.0.0.1"), "{busy}");
    }

    #[test]
    fn window_programs_are_told_apart() {
        let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
        assert_eq!(subsystem(system.join("notepad.exe")), Some(2));
        assert_eq!(subsystem(system.join("cmd.exe")), Some(3));
    }
}
