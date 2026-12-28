mod ai;
mod commands;
mod db;
mod error;
mod sql;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())?;
            }
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = store::Store::open(&dir.join("queryfox.db"), Box::new(store::secrets::OsSecrets))
                .map_err(|e| std::io::Error::other(e.message))?;
            app.manage(store);
            app.manage(commands::Sessions::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::connections::list_connections,
            commands::connections::create_connection,
            commands::connections::update_connection,
            commands::connections::delete_connection,
            commands::connections::test_connection,
            commands::connections::test_saved_connection,
            commands::connections::connect_connection,
            commands::connections::disconnect_connection,
            commands::connections::connected_ids,
            commands::explorer::list_schemas,
            commands::explorer::list_tables,
            commands::explorer::describe_table,
            commands::explorer::list_routines,
            commands::explorer::completion_metadata,
            commands::query::run_query,
            commands::query::cancel_query,
            commands::query::transaction,
            commands::query::open_transactions,
            commands::rows::browse_rows,
            commands::rows::count_rows,
            commands::rows::apply_changes,
            commands::explorer::describe_objects,
            commands::explorer::table_ddl,
            commands::explorer::routine_definition,
            commands::explorer::schema_model,
            commands::library::list_history,
            commands::library::delete_history_entry,
            commands::library::clear_history,
            commands::library::list_saved,
            commands::library::create_saved,
            commands::library::delete_saved,
            commands::ai::get_ai_settings,
            commands::ai::save_ai_settings,
            commands::ai::delete_ai_settings,
            commands::ai::list_ai_models,
            commands::ai::ask_ai,
            commands::files::save_file,
            commands::files::pick_database_file,
            commands::settings::get_query_limits,
            commands::settings::save_query_limits,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the application");
}
