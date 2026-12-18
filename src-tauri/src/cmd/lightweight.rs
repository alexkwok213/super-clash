use crate::{core::lightweight, utils::window_manager::WindowManager};

use super::CmdResult;

#[tauri::command]
#[specta::specta]
pub async fn entry_lightweight_mode() -> CmdResult {
    lightweight::entry_lightweight_mode().await;
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn restore_main_window() -> CmdResult {
    if !lightweight::exit_lightweight_mode().await {
        WindowManager::show_main_window().await;
    }
    if WindowManager::get_main_window().is_none() {
        return Err("Could not restore the main window".into());
    }
    Ok(())
}
