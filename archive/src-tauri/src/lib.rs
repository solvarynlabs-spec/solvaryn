mod crypto;
mod db;
mod error;
mod models;

use crate::error::{AppError, AppResult};
use crate::models::*;
use parking_lot::Mutex;
use rusqlite::OptionalExtension;
use std::collections::HashMap;
use tauri::State;

pub struct AppState {
    pub sessions: Mutex<HashMap<String, String>>,
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn load_settings(conn: &rusqlite::Connection) -> AppResult<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
    let mut map = HashMap::new();
    for row in rows {
        let (key, value) = row?;
        map.insert(key, value);
    }
    if map.is_empty() {
        map.insert("currency".into(), "DZD".into());
        map.insert("locale".into(), "fr".into());
        map.insert("uiTheme".into(), "light".into());
    }
    Ok(map)
}

fn current_session(conn: &rusqlite::Connection) -> AppResult<Option<SessionInfo>> {
    let row: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT token, user_id, locked FROM sessions LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    let Some((token, user_id, locked)) = row else {
        return Ok(None);
    };
    let user = load_user(conn, &user_id)?;
    Ok(Some(SessionInfo {
        token,
        user,
        locked: locked == 1,
    }))
}

fn load_user(conn: &rusqlite::Connection, user_id: &str) -> AppResult<UserAccount> {
    conn.query_row(
        "SELECT id, email, display_name, role, permissions FROM users WHERE id = ?1",
        [user_id],
        |row| {
            let permissions: String = row.get(4)?;
            Ok(UserAccount {
                id: row.get(0)?,
                email: row.get(1)?,
                display_name: row.get(2)?,
                role: row.get(3)?,
                permissions: serde_json::from_str(&permissions).unwrap_or_default(),
            })
        },
    )
    .map_err(Into::into)
}

fn require_session(conn: &rusqlite::Connection) -> AppResult<SessionInfo> {
    match current_session(conn)? {
        Some(session) if !session.locked => Ok(session),
        _ => Err(AppError::from("SESSION_REQUIRED")),
    }
}

fn load_license(conn: &rusqlite::Connection) -> AppResult<Option<LicensePayload>> {
    let payload: Option<String> = conn
        .query_row("SELECT payload FROM licenses LIMIT 1", [], |row| row.get(0))
        .optional()?;
    match payload {
        Some(raw) => {
            let mut license: LicensePayload = serde_json::from_str(&raw)?;
            if let Some(expires) = &license.expires_at {
                if expires < &now() {
                    license.status = "expired".into();
                }
            }
            Ok(Some(license))
        }
        None => Ok(None),
    }
}

fn assert_module(product_id: &str, license: &Option<LicensePayload>, module_id: &str) -> AppResult<()> {
    let allowed = product_modules(product_id);
    if !allowed.iter().any(|item| item == module_id) {
        return Err(AppError::from("MODULE_FORBIDDEN"));
    }
    if module_id == "core" || module_id == "settings" {
        return Ok(());
    }
    match license {
        Some(license) if license.status == "active" && license.modules.iter().any(|item| item == module_id) => Ok(()),
        Some(license) if license.status == "expired" && license.modules.iter().any(|item| item == module_id) => Ok(()),
        _ => Err(AppError::from("MODULE_FORBIDDEN")),
    }
}

fn assert_writable(license: &Option<LicensePayload>) -> AppResult<()> {
    match license {
        Some(license) if license.status == "active" => Ok(()),
        _ => Err(AppError::from("LICENSE_READ_ONLY")),
    }
}

fn trial_license(product_id: &str) -> LicensePayload {
    LicensePayload {
        license_id: uuid::Uuid::new_v4().to_string(),
        customer_id: "local".into(),
        product_id: product_id.into(),
        modules: product_modules(product_id),
        features: vec!["trial".into()],
        kind: "trial".into(),
        activated_at: now(),
        expires_at: Some((chrono::Utc::now() + chrono::Duration::days(14)).to_rfc3339()),
        seats: 1,
        users: 3,
        status: "active".into(),
    }
}

#[tauri::command]
fn bootstrap(product_id: String) -> AppResult<BootstrapState> {
    let conn = db::open(&product_id)?;
    let company = conn
        .query_row("SELECT id, name, currency, locale FROM companies LIMIT 1", [], |row| {
            Ok(Company {
                id: row.get(0)?,
                name: row.get(1)?,
                currency: row.get(2)?,
                locale: row.get(3)?,
            })
        })
        .optional()?;
    let user_count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |row| row.get(0))?;
    Ok(BootstrapState {
        needs_setup: company.is_none() || user_count == 0,
        product_id,
        company,
        session: current_session(&conn)?,
        license: load_license(&conn)?,
        settings: load_settings(&conn)?,
    })
}

#[tauri::command]
fn setup_workspace(input: SetupInput) -> AppResult<BootstrapState> {
    let conn = db::open(&input.product_id)?;
    let existing: i64 = conn.query_row("SELECT COUNT(*) FROM companies", [], |row| row.get(0))?;
    if existing > 0 {
        return Err(AppError::from("ALREADY_SETUP"));
    }
    let company_id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO companies (id, name, currency, locale) VALUES (?1, ?2, 'DZD', 'fr')",
        rusqlite::params![company_id, input.company_name],
    )?;
    let user_id = uuid::Uuid::new_v4().to_string();
    let hash = crypto::hash_password(&input.password)?;
    let permissions = serde_json::to_string(&role_permissions("admin"))?;
    conn.execute(
        "INSERT INTO users (id, email, display_name, password_hash, role, permissions) VALUES (?1, ?2, ?3, ?4, 'admin', ?5)",
        rusqlite::params![user_id, input.email.to_lowercase(), input.admin_name, hash, permissions],
    )?;
    let token = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sessions (token, user_id, locked) VALUES (?1, ?2, 0)",
        rusqlite::params![token, user_id],
    )?;
    let license = trial_license(&input.product_id);
    conn.execute(
        "INSERT INTO licenses (id, payload, signature, status) VALUES (?1, ?2, ?3, 'active')",
        rusqlite::params![license.license_id, serde_json::to_string(&license)?, "trial-local"],
    )?;
    db::audit(&conn, Some(&user_id), "setup", Some("company"), Some(&company_id))?;
    bootstrap(input.product_id)
}

#[tauri::command]
fn login(product_id: String, email: String, password: String) -> AppResult<SessionInfo> {
    let conn = db::open(&product_id)?;
    let row: Option<(String, String)> = conn
        .query_row(
            "SELECT id, password_hash FROM users WHERE email = ?1",
            [email.to_lowercase()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((user_id, hash)) = row else {
        return Err(AppError::from("INVALID_CREDENTIALS"));
    };
    if !crypto::verify_password(&password, &hash)? {
        return Err(AppError::from("INVALID_CREDENTIALS"));
    }
    conn.execute("DELETE FROM sessions", [])?;
    let token = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sessions (token, user_id, locked) VALUES (?1, ?2, 0)",
        rusqlite::params![token, user_id],
    )?;
    db::audit(&conn, Some(&user_id), "login", None, None)?;
    Ok(SessionInfo {
        token,
        user: load_user(&conn, &user_id)?,
        locked: false,
    })
}

#[tauri::command]
fn logout(product_id: String) -> AppResult<()> {
    let conn = db::open(&product_id)?;
    conn.execute("DELETE FROM sessions", [])?;
    Ok(())
}

#[tauri::command]
fn lock_session(product_id: String) -> AppResult<()> {
    let conn = db::open(&product_id)?;
    conn.execute("UPDATE sessions SET locked = 1", [])?;
    Ok(())
}

#[tauri::command]
fn unlock_session(product_id: String, password: String) -> AppResult<SessionInfo> {
    let conn = db::open(&product_id)?;
    let session = current_session(&conn)?.ok_or_else(|| AppError::from("SESSION_REQUIRED"))?;
    let hash: String = conn.query_row(
        "SELECT password_hash FROM users WHERE id = ?1",
        [&session.user.id],
        |row| row.get(0),
    )?;
    if !crypto::verify_password(&password, &hash)? {
        return Err(AppError::from("INVALID_CREDENTIALS"));
    }
    conn.execute("UPDATE sessions SET locked = 0", [])?;
    current_session(&conn)?.ok_or_else(|| AppError::from("SESSION_REQUIRED"))
}

#[tauri::command]
fn list_entities(product_id: String, entity: String, module_id: String) -> AppResult<Vec<EntityRecord>> {
    let conn = db::open(&product_id)?;
    require_session(&conn)?;
    if entity_module(&entity) != Some(module_id.as_str()) {
        return Err(AppError::from("MODULE_FORBIDDEN"));
    }
    let license = load_license(&conn)?;
    assert_module(&product_id, &license, &module_id)?;
    let mut stmt = conn.prepare(
        "SELECT id, entity, data, created_at, updated_at FROM entities WHERE entity = ?1 AND deleted_at IS NULL",
    )?;
    let rows = stmt.query_map([entity], |row| {
        let data: String = row.get(2)?;
        Ok(EntityRecord {
            id: row.get(0)?,
            entity: row.get(1)?,
            data: serde_json::from_str(&data).unwrap_or_default(),
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

#[tauri::command]
fn save_entity(
    product_id: String,
    entity: String,
    module_id: String,
    data: HashMap<String, serde_json::Value>,
    id: Option<String>,
) -> AppResult<EntityRecord> {
    let conn = db::open(&product_id)?;
    let session = require_session(&conn)?;
    if entity_module(&entity) != Some(module_id.as_str()) {
        return Err(AppError::from("MODULE_FORBIDDEN"));
    }
    let license = load_license(&conn)?;
    assert_module(&product_id, &license, &module_id)?;
    assert_writable(&license)?;
    let stamp = now();
    let payload = serde_json::to_string(&data)?;
    if let Some(existing_id) = id {
        conn.execute(
            "UPDATE entities SET data = ?1, updated_at = ?2 WHERE id = ?3 AND entity = ?4",
            rusqlite::params![payload, stamp, existing_id, entity],
        )?;
        db::audit(&conn, Some(&session.user.id), "update", Some(&entity), Some(&existing_id))?;
        return Ok(EntityRecord {
            id: existing_id,
            entity,
            data,
            created_at: stamp.clone(),
            updated_at: stamp,
        });
    }
    let new_id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO entities (id, entity, data, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        rusqlite::params![new_id, entity, payload, stamp, stamp],
    )?;
    db::audit(&conn, Some(&session.user.id), "create", Some(&entity), Some(&new_id))?;
    Ok(EntityRecord {
        id: new_id,
        entity,
        data,
        created_at: stamp.clone(),
        updated_at: stamp,
    })
}

#[tauri::command]
fn delete_entity(product_id: String, entity: String, module_id: String, id: String) -> AppResult<()> {
    let conn = db::open(&product_id)?;
    let session = require_session(&conn)?;
    let license = load_license(&conn)?;
    assert_module(&product_id, &license, &module_id)?;
    assert_writable(&license)?;
    conn.execute(
        "UPDATE entities SET deleted_at = ?1 WHERE id = ?2 AND entity = ?3",
        rusqlite::params![now(), id, entity],
    )?;
    db::audit(&conn, Some(&session.user.id), "delete", Some(&entity), Some(&id))?;
    Ok(())
}

#[tauri::command]
fn save_settings(product_id: String, settings: HashMap<String, String>) -> AppResult<()> {
    let conn = db::open(&product_id)?;
    require_session(&conn)?;
    for (key, value) in settings {
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            rusqlite::params![key, value],
        )?;
    }
    Ok(())
}

#[tauri::command]
fn list_users(product_id: String) -> AppResult<Vec<UserAccount>> {
    let conn = db::open(&product_id)?;
    let session = require_session(&conn)?;
    if !session.user.permissions.iter().any(|item| item == "settings.users") {
        return Err(AppError::from("PERMISSION_DENIED"));
    }
    let mut stmt = conn.prepare("SELECT id FROM users")?;
    let ids = stmt.query_map([], |row| row.get::<_, String>(0))?;
    let mut users = Vec::new();
    for id in ids {
        users.push(load_user(&conn, &id?)?);
    }
    Ok(users)
}

#[tauri::command]
fn create_user(product_id: String, input: CreateUserInput) -> AppResult<UserAccount> {
    let conn = db::open(&product_id)?;
    let session = require_session(&conn)?;
    if !session.user.permissions.iter().any(|item| item == "settings.users") {
        return Err(AppError::from("PERMISSION_DENIED"));
    }
    let license = load_license(&conn)?;
    assert_writable(&license)?;
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM users", [], |row| row.get(0))?;
    if let Some(license) = &license {
        if count as u32 >= license.users {
            return Err(AppError::from("USER_LIMIT"));
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    let hash = crypto::hash_password(&input.password)?;
    let permissions = serde_json::to_string(&role_permissions(&input.role))?;
    conn.execute(
        "INSERT INTO users (id, email, display_name, password_hash, role, permissions) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![id, input.email.to_lowercase(), input.display_name, hash, input.role, permissions],
    )?;
    load_user(&conn, &id)
}

#[tauri::command]
fn activate_license(product_id: String, signed: SignedLicense) -> AppResult<LicensePayload> {
    let conn = db::open(&product_id)?;
    require_session(&conn)?;
    if signed.payload.product_id != product_id {
        return Err(AppError::from("LICENSE_PRODUCT_MISMATCH"));
    }
    let public_key = option_env!("SOLVARYN_LICENSE_PUBLIC_KEY").unwrap_or("");
    if public_key.is_empty() {
        if !cfg!(debug_assertions) {
            return Err(AppError::from("LICENSE_PUBLIC_KEY_MISSING"));
        }
    } else {
        let payload = serde_json::to_string(&signed.payload)?;
        if !crypto::verify_license_signature(public_key, &payload, &signed.signature)? {
            return Err(AppError::from("LICENSE_INVALID"));
        }
    }
    conn.execute("DELETE FROM licenses", [])?;
    conn.execute(
        "INSERT INTO licenses (id, payload, signature, status) VALUES (?1, ?2, ?3, ?4)",
        rusqlite::params![
            signed.payload.license_id,
            serde_json::to_string(&signed.payload)?,
            signed.signature,
            signed.payload.status
        ],
    )?;
    Ok(signed.payload)
}

#[tauri::command]
fn issue_studio_license(product_id: String, modules: Vec<String>) -> AppResult<LicensePayload> {
    if !cfg!(debug_assertions) {
        return Err(AppError::from("STUDIO_DISABLED"));
    }
    let conn = db::open(&product_id)?;
    let mut license = trial_license(&product_id);
    license.kind = "enterprise".into();
    license.modules = modules;
    license.features = vec!["studio".into()];
    conn.execute("DELETE FROM licenses", [])?;
    conn.execute(
        "INSERT INTO licenses (id, payload, signature, status) VALUES (?1, ?2, 'studio', 'active')",
        rusqlite::params![license.license_id, serde_json::to_string(&license)?],
    )?;
    Ok(license)
}

#[tauri::command]
fn dashboard(product_id: String) -> AppResult<serde_json::Value> {
    let conn = db::open(&product_id)?;
    require_session(&conn)?;
    let mut stmt = conn.prepare(
        "SELECT entity, COUNT(*) FROM entities WHERE deleted_at IS NULL GROUP BY entity",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))?;
    let mut counts = serde_json::Map::new();
    let mut series = Vec::new();
    for row in rows {
        let (name, value) = row?;
        counts.insert(name.clone(), serde_json::json!(value));
        series.push(serde_json::json!({ "name": name, "value": value }));
    }
    Ok(serde_json::json!({ "counts": counts, "series": series }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            sessions: Mutex::new(HashMap::new()),
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            setup_workspace,
            login,
            logout,
            lock_session,
            unlock_session,
            list_entities,
            save_entity,
            delete_entity,
            save_settings,
            list_users,
            create_user,
            activate_license,
            issue_studio_license,
            dashboard
        ])
        .run(tauri::generate_context!())
        .expect("error while running Solvaryn");
}

#[allow(dead_code)]
fn _keep_state(_: State<AppState>) {}
