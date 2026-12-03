mod core;

use core::board::take_point;
use core::engine::Engine;
use core::rules::{Color, Turn};

use std::cell::RefCell;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = performance)]
    fn now() -> f64;
}

#[wasm_bindgen(start)]
pub fn start() {
    #[cfg(feature = "console_error_panic_hook")]
    console_error_panic_hook::set_once();
}

thread_local! {
    static ENGINE: RefCell<Engine> = RefCell::new(Engine::new(0x1234_5678_9abc_def0));
}

#[wasm_bindgen]
pub fn init(seed: u32) {
    ENGINE.with(|e| e.borrow_mut().set_seed(seed as u64));
}

/// Use 1 for the CRJM 2027 reserve rule or 0 for legacy play.
/// Set the version for each request when sharing an engine across games.
#[wasm_bindgen]
pub fn set_rules_version(version: u8) {
    ENGINE.with(|e| e.borrow_mut().set_rules_version(version));
}

#[wasm_bindgen]
pub fn set_position(board: js_sys::Uint8Array, to_play: u8) -> Result<(), JsValue> {
    if board.length() != 81 {
        return Err(JsValue::from_str("board must be Uint8Array(81)"));
    }
    let v = board.to_vec();
    let mut black = 0u128;
    let mut white = 0u128;
    for (i, &b) in v.iter().enumerate() {
        match b {
            0 => {}
            1 => black |= 1u128 << i,
            2 => white |= 1u128 << i,
            _ => return Err(JsValue::from_str("invalid cell value (expected 0/1/2)")),
        }
    }
    if (black & white) != 0 {
        return Err(JsValue::from_str("invalid board: overlap"));
    }
    let side = if to_play == 1 {
        Color::White
    } else {
        Color::Black
    };
    ENGINE.with(|e| e.borrow_mut().set_position(black, white, side));
    Ok(())
}

#[wasm_bindgen]
pub fn best_move(time_ms: u32, level: u8) -> i32 {
    ENGINE.with(|e| e.borrow_mut().best_move(time_ms, level, now))
}

#[wasm_bindgen]
pub fn apply_move(idx: i32) -> Result<JsValue, JsValue> {
    if !(0..=80).contains(&idx) {
        return Err(JsValue::from_str("idx out of range"));
    }
    ENGINE.with(|e| {
        let mut eng = e.borrow_mut();
        let Some((next, captured)) = eng.state.apply_move(idx as u8) else {
            let out = js_sys::Object::new();
            js_sys::Reflect::set(&out, &JsValue::from_str("ok"), &JsValue::FALSE)?;
            return Ok(out.into());
        };
        let winner = if captured == 0 {
            0
        } else {
            eng.state.to_play as u8 + 1
        };
        eng.state = next;
        let out = js_sys::Object::new();
        js_sys::Reflect::set(&out, &JsValue::from_str("ok"), &JsValue::TRUE)?;
        js_sys::Reflect::set(
            &out,
            &JsValue::from_str("captured"),
            &JsValue::from_f64(captured as f64),
        )?;
        js_sys::Reflect::set(
            &out,
            &JsValue::from_str("winner"),
            &JsValue::from_f64(winner as f64),
        )?;
        Ok(out.into())
    })
}

#[wasm_bindgen]
pub fn legal_moves() -> JsValue {
    ENGINE.with(|e| {
        let eng = e.borrow();
        let turn = Turn::new(eng.state);
        let mut moves = if turn.captures != 0 {
            turn.captures
        } else {
            turn.legal
        };
        let arr = js_sys::Array::new();
        while moves != 0 {
            arr.push(&JsValue::from_f64(take_point(&mut moves) as f64));
        }
        arr.into()
    })
}

#[wasm_bindgen]
pub fn stats() -> JsValue {
    ENGINE.with(|e| {
        let eng = e.borrow();
        let s = eng.last_stats;
        let out = js_sys::Object::new();
        let _ = js_sys::Reflect::set(
            &out,
            &JsValue::from_str("nodes"),
            &JsValue::from_f64(s.nodes as f64),
        );
        let _ = js_sys::Reflect::set(
            &out,
            &JsValue::from_str("depth"),
            &JsValue::from_f64(s.depth as f64),
        );
        let _ = js_sys::Reflect::set(&out, &JsValue::from_str("ttHits"), &JsValue::from_f64(0.0));
        let _ = js_sys::Reflect::set(
            &out,
            &JsValue::from_str("ttProbes"),
            &JsValue::from_f64(0.0),
        );
        let _ = js_sys::Reflect::set(
            &out,
            &JsValue::from_str("cutoffs"),
            &JsValue::from_f64(s.cutoffs as f64),
        );
        let _ = js_sys::Reflect::set(
            &out,
            &JsValue::from_str("elapsedMs"),
            &JsValue::from_f64(s.elapsed_ms as f64),
        );
        out.into()
    })
}

#[cfg(test)]
mod tests;
