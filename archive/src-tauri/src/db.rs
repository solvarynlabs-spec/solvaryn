use crate::error::AppResult;
use rusqlite::Connection;
use std::fs;
use std::path::PathBuf;

pub fn data_dir(product_id: &str) -> AppResult<PathBuf> {
    let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("Solvaryn").join(product_id).join("data");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

pub fn open(product_id: &str) -> AppResult<Connection> {
    let path = data_dir(product_id)?.join("solvaryn.db");
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS companies (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            currency TEXT NOT NULL,
            locale TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL,
            permissions TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            locked INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS licenses (
            id TEXT PRIMARY KEY,
            payload TEXT NOT NULL,
            signature TEXT NOT NULL,
            status TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS entities (
            id TEXT PRIMARY KEY,
            entity TEXT NOT NULL,
            data TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            deleted_at TEXT
        );
        CREATE TABLE IF NOT EXISTS audit_log (
            id TEXT PRIMARY KEY,
            actor_id TEXT,
            action TEXT NOT NULL,
            entity TEXT,
            entity_id TEXT,
            payload TEXT,
            created_at TEXT NOT NULL
        );
        ",
    )?;
    Ok(conn)
}

pub fn audit(conn: &Connection, actor: Option<&str>, action: &str, entity: Option<&str>, entity_id: Option<&str>) -> AppResult<()> {
    conn.execute(
        "INSERT INTO audit_log (id, actor_id, action, entity, entity_id, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            actor,
            action,
            entity,
            entity_id,
            Option::<String>::None,
            chrono::Utc::now().to_rfc3339()
        ],
    )?;
    Ok(())
}
