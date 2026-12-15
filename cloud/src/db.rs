//! Thin D1 helpers. Every value goes in as a bound parameter, never into the SQL text.

use serde::de::DeserializeOwned;
use wasm_bindgen::JsValue;
use worker::*;

pub trait Arg {
    fn js(&self) -> JsValue;
}
impl Arg for str {
    fn js(&self) -> JsValue {
        JsValue::from_str(self)
    }
}
impl Arg for String {
    fn js(&self) -> JsValue {
        JsValue::from_str(self)
    }
}
impl Arg for u64 {
    fn js(&self) -> JsValue {
        JsValue::from_f64(*self as f64)
    }
}
impl Arg for i64 {
    fn js(&self) -> JsValue {
        JsValue::from_f64(*self as f64)
    }
}
impl Arg for u32 {
    fn js(&self) -> JsValue {
        JsValue::from_f64(*self as f64)
    }
}
impl Arg for usize {
    fn js(&self) -> JsValue {
        JsValue::from_f64(*self as f64)
    }
}
impl Arg for bool {
    fn js(&self) -> JsValue {
        JsValue::from_f64(if *self { 1.0 } else { 0.0 })
    }
}
impl<T: Arg + ?Sized> Arg for &T {
    fn js(&self) -> JsValue {
        (**self).js()
    }
}
impl<T: Arg> Arg for Option<T> {
    fn js(&self) -> JsValue {
        match self {
            Some(v) => v.js(),
            None => JsValue::NULL,
        }
    }
}

/// `args![a, b]`: bound parameters for a statement.
#[macro_export]
macro_rules! args {
    ($($e:expr),* $(,)?) => { [$($crate::db::Arg::js(&$e)),*] };
}

pub fn stmt(db: &D1Database, sql: &str, args: &[JsValue]) -> Result<D1PreparedStatement> {
    db.prepare(sql).bind(args)
}

/// Run a write; returns how many rows it changed (so single-use claims can be atomic: `changes == 1`).
pub async fn exec(db: &D1Database, sql: &str, args: &[JsValue]) -> Result<usize> {
    let r = stmt(db, sql, args)?.run().await?;
    if let Some(e) = r.error() {
        return Err(Error::RustError(e));
    }
    Ok(r.meta()?.and_then(|m| m.changes).unwrap_or(0))
}

pub async fn one<T: DeserializeOwned>(db: &D1Database, sql: &str, args: &[JsValue]) -> Result<Option<T>> {
    stmt(db, sql, args)?.first::<T>(None).await
}

pub async fn all<T: DeserializeOwned>(db: &D1Database, sql: &str, args: &[JsValue]) -> Result<Vec<T>> {
    stmt(db, sql, args)?.all().await?.results::<T>()
}

/// Several writes in one round trip, all or nothing.
pub async fn batch(db: &D1Database, stmts: Vec<D1PreparedStatement>) -> Result<()> {
    for r in db.batch(stmts).await? {
        if let Some(e) = r.error() {
            return Err(Error::RustError(e));
        }
    }
    Ok(())
}
