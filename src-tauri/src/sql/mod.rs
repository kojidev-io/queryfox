//! Reading and writing SQL text. Nothing here talks to a database.

mod classify;
pub mod edit;
mod lexer;
mod params;
mod scope;

pub use classify::{Statement, classify, has_second_statement};
pub use params::{BindError, bind, literal};
pub use scope::{Scope, scope_violation};
