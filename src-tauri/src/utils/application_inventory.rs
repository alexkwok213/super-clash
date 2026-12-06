#[derive(serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstalledApplication {
    pub name: String,
    pub path: String,
    pub icon_png: Option<String>,
    pub system: bool,
}

pub(crate) async fn installed_applications(include_icons: bool) -> anyhow::Result<Vec<InstalledApplication>> {
    #[cfg(windows)]
    {
        let script = concat!(
            include_str!("../cmd/application-icon.ps1"),
            "\n",
            include_str!("../cmd/installed-applications.ps1")
        );
        if include_icons {
            run_application_script(script, &[]).await
        } else {
            let script = format!("$skipApplicationIcons = $true; {script}");
            run_application_script(&script, &[]).await
        }
    }
    #[cfg(not(windows))]
    {
        let _ = include_icons;
        Ok(Vec::new())
    }
}

#[cfg(windows)]
pub(crate) async fn run_application_script<T: serde::de::DeserializeOwned>(
    code: &str,
    input: &[u8],
) -> anyhow::Result<T> {
    use anyhow::{Context as _, ensure};
    use std::{ffi::OsString, os::windows::ffi::OsStringExt as _, path::PathBuf, process::Stdio, time::Duration};
    use tokio::io::AsyncWriteExt as _;
    use windows_sys::Win32::System::{SystemInformation::GetSystemDirectoryW, Threading::CREATE_NO_WINDOW};

    let mut system_path = [0_u16; 260];
    // The API writes no more than the supplied buffer length, including its terminator.
    let len = unsafe { GetSystemDirectoryW(system_path.as_mut_ptr(), system_path.len() as u32) } as usize;
    ensure!(
        len != 0 && len < system_path.len(),
        "Windows system directory is unavailable"
    );
    let powershell =
        PathBuf::from(OsString::from_wide(&system_path[..len])).join(r"WindowsPowerShell\v1.0\powershell.exe");
    let mut command = tokio::process::Command::new(powershell);
    command
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command"])
        .arg(code);
    let output = tokio::time::timeout(Duration::from_secs(12), async {
        let mut child = command.spawn()?;
        let mut stdin = child.stdin.take().context("Opening Windows application reader input")?;
        stdin.write_all(input).await?;
        drop(stdin);
        Ok::<_, anyhow::Error>(child.wait_with_output().await?)
    })
    .await
    .context("Reading Windows application information timed out")??;
    ensure!(
        output.status.success(),
        "Windows could not read application information"
    );
    serde_json::from_slice(&output.stdout).context("Windows returned invalid application information")
}
