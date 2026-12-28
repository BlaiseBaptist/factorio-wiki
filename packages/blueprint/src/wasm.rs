//! Raw memory exports for the browser: write UTF-8 JSON into `bp_alloc` memory, call `bp_solve`, then
//! read `bp_out_len()` bytes of JSON at the returned address.

use std::cell::RefCell;

thread_local! {
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn bp_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// # Safety
/// `ptr` and `len` must come from one `bp_alloc` call; this frees that memory.
#[no_mangle]
pub unsafe extern "C" fn bp_solve(ptr: *mut u8, len: usize) -> *const u8 {
    let input = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len));
    let out = crate::answer(&String::from_utf8_lossy(&input)).to_string().into_bytes();
    OUT.with(|o| {
        *o.borrow_mut() = out;
        o.borrow().as_ptr()
    })
}

#[no_mangle]
pub extern "C" fn bp_out_len() -> usize {
    OUT.with(|o| o.borrow().len())
}
