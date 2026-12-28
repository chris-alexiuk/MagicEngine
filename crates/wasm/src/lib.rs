//! The rules engine for the browser (and anything else that runs WebAssembly), with nothing generated in between: text goes in
//! and out of the module's memory as UTF-8. `packages/engine/src/wasm.ts` is the other side.

use magicengine::api::Core;
use std::cell::RefCell;

thread_local! {
    static CORE: RefCell<Core> = RefCell::default();
    /// The latest answer: the other side reads it before it calls again.
    static ANSWER: RefCell<String> = RefCell::default();
}
/// Room for so many bytes, to write a text into. It is given back by the call it is passed to.
#[unsafe(no_mangle)]
pub extern "C" fn room(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}
/// Calls the engine. Returns where the answer is; `answer_length` says how long.
///
/// # Safety
/// `name` and `args` come from `room`, for just these lengths, and are filled with UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn call(name: *mut u8, name_len: usize, game: u32, args: *mut u8, args_len: usize) -> *const u8 {
    std::panic::set_hook(Box::new(|info| {
        // (What was borrowed when it broke stays so: the text goes where nothing was reading.)
        let _ = ANSWER.try_with(|a| a.try_borrow_mut().map(|mut a| *a = info.to_string()));
    }));
    let (name, args) = unsafe { (String::from_raw_parts(name, name_len, name_len), String::from_raw_parts(args, args_len, args_len)) };
    let text = CORE.with_borrow_mut(|core| core.answer(&name, game, &args));
    ANSWER.with_borrow_mut(|a| {
        *a = text;
        a.as_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn answer_length() -> usize {
    ANSWER.with_borrow(|a| a.len())
}
/// Where the latest answer is — or, once the engine has broken, what it said of that.
#[unsafe(no_mangle)]
pub extern "C" fn answer() -> *const u8 {
    ANSWER.with_borrow(|a| a.as_ptr())
}
