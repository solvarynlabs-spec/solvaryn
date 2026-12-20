use crate::error::{AppError, AppResult};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use base64::Engine;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use rand::rngs::OsRng;

pub fn hash_password(password: &str) -> AppResult<String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|err| AppError::Message(err.to_string()))
}

pub fn verify_password(password: &str, hash: &str) -> AppResult<bool> {
    let parsed = PasswordHash::new(hash).map_err(|err| AppError::Message(err.to_string()))?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}

pub fn verify_license_signature(public_key_b64: &str, payload: &str, signature_b64: &str) -> AppResult<bool> {
    let key_bytes = base64::engine::general_purpose::STANDARD
        .decode(public_key_b64)
        .map_err(|err| AppError::Message(err.to_string()))?;
    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(signature_b64)
        .map_err(|err| AppError::Message(err.to_string()))?;
    let key_array: [u8; 32] = key_bytes
        .try_into()
        .map_err(|_| AppError::Message("LICENSE_INVALID".into()))?;
    let sig_array: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| AppError::Message("LICENSE_INVALID".into()))?;
    let key = VerifyingKey::from_bytes(&key_array).map_err(|err| AppError::Message(err.to_string()))?;
    let signature = Signature::from_bytes(&sig_array);
    Ok(key.verify(payload.as_bytes(), &signature).is_ok())
}
