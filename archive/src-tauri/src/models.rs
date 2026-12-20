use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Company {
    pub id: String,
    pub name: String,
    pub currency: String,
    pub locale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserAccount {
    pub id: String,
    pub email: String,
    pub display_name: String,
    pub role: String,
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub token: String,
    pub user: UserAccount,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicensePayload {
    pub license_id: String,
    pub customer_id: String,
    pub product_id: String,
    pub modules: Vec<String>,
    pub features: Vec<String>,
    pub kind: String,
    pub activated_at: String,
    pub expires_at: Option<String>,
    pub seats: u32,
    pub users: u32,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignedLicense {
    pub payload: LicensePayload,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityRecord {
    pub id: String,
    pub entity: String,
    pub data: HashMap<String, serde_json::Value>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapState {
    pub needs_setup: bool,
    pub product_id: String,
    pub company: Option<Company>,
    pub session: Option<SessionInfo>,
    pub license: Option<LicensePayload>,
    pub settings: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupInput {
    pub product_id: String,
    pub company_name: String,
    pub admin_name: String,
    pub email: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateUserInput {
    pub email: String,
    pub display_name: String,
    pub password: String,
    pub role: String,
}

pub fn role_permissions(role: &str) -> Vec<String> {
    let admin = vec![
        "core.read",
        "catalog.read",
        "catalog.write",
        "pos.read",
        "pos.sell",
        "pos.manage",
        "stock.read",
        "stock.write",
        "invoice.read",
        "invoice.write",
        "crm.read",
        "crm.write",
        "hr.read",
        "hr.write",
        "finance.read",
        "finance.write",
        "payroll.read",
        "payroll.write",
        "reports.read",
        "settings.read",
        "settings.users",
        "settings.license",
    ];
    match role {
        "admin" => admin.into_iter().map(str::to_string).collect(),
        "manager" => admin
            .into_iter()
            .filter(|item| !item.starts_with("settings.") || *item == "settings.read")
            .map(str::to_string)
            .collect(),
        _ => vec![
            "core.read",
            "catalog.read",
            "pos.read",
            "pos.sell",
            "stock.read",
            "invoice.read",
            "crm.read",
            "hr.read",
            "finance.read",
            "payroll.read",
            "reports.read",
            "settings.read",
        ]
        .into_iter()
        .map(str::to_string)
        .collect(),
    }
}

pub fn product_modules(product_id: &str) -> Vec<String> {
    match product_id {
        "pos" => vec!["core", "catalog", "pos", "reports", "settings"],
        "stock" => vec!["core", "catalog", "stock", "reports", "settings"],
        "invoice" => vec!["core", "catalog", "invoice", "reports", "settings"],
        "erp" => vec![
            "core", "catalog", "pos", "stock", "invoice", "crm", "hr", "finance", "payroll",
            "reports", "settings",
        ],
        "crm" => vec!["core", "crm", "reports", "settings"],
        "hr" => vec!["core", "hr", "reports", "settings"],
        "finance" => vec!["core", "finance", "reports", "settings"],
        "payroll" => vec!["core", "hr", "payroll", "reports", "settings"],
        _ => vec!["core", "settings"],
    }
    .into_iter()
    .map(str::to_string)
    .collect()
}

pub fn entity_module(entity: &str) -> Option<&'static str> {
    Some(match entity {
        "products" | "categories" => "catalog",
        "suppliers" | "warehouses" | "stock_moves" | "inventories" => "stock",
        "sales" | "cash_sessions" | "cashiers" => "pos",
        "customers" | "quotes" | "invoices" => "invoice",
        "contacts" | "leads" | "opportunities" => "crm",
        "employees" | "departments" | "leave_requests" => "hr",
        "finance_accounts" | "finance_transactions" => "finance",
        "pay_runs" | "payslips" => "payroll",
        _ => return None,
    })
}
