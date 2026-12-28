//! The rules engine for Node: one function, `call(name, game, args)` (`magicengine::api`).

use magicengine::api::Core;
use napi_derive::napi;
use std::cell::RefCell;

#[global_allocator]
static ALLOCATOR: mimalloc::MiMalloc = mimalloc::MiMalloc;

thread_local! {
    static CORE: RefCell<Core> = RefCell::default();
}
/// The first character of the answer says how it went: `+` and JSON, `-` and a reason, `?`: that game isn't here any more.
#[napi]
pub fn call(name: String, game: u32, args: String) -> napi::Result<String> {
    CORE.with_borrow_mut(|core| std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| core.answer(&name, game, &args)))).map_err(|e| {
        let why = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string()));
        napi::Error::from_reason(format!("the engine broke: {}", why.unwrap_or_default()))
    })
}
