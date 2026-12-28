//! Lets through so many a second, and a few at once.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

pub struct Bucket {
    left: f64,
    at: Instant,
    most: f64,
    per_second: f64,
}
impl Bucket {
    pub fn new(most: f64, per_second: f64) -> Bucket {
        Bucket { left: most, at: Instant::now(), most, per_second }
    }
    fn now(&self) -> f64 {
        (self.left + self.at.elapsed().as_secs_f64() * self.per_second).min(self.most)
    }
    pub fn take(&mut self) -> bool {
        self.left = self.now();
        self.at = Instant::now();
        let ok = self.left >= 1.0;
        if ok {
            self.left -= 1.0;
        }
        ok
    }
}

/// One for each address.
pub struct Limits {
    most: f64,
    per_second: f64,
    by: Mutex<HashMap<String, Bucket>>,
}
impl Limits {
    pub fn new(most: f64, per_second: f64) -> Limits {
        Limits { most, per_second, by: Mutex::default() }
    }
    pub fn take(&self, who: &str) -> bool {
        let mut by = self.by.lock().unwrap();
        // (Now and then, those who have been quiet long enough are forgotten.)
        if by.len() >= 1024 && by.len().is_power_of_two() {
            by.retain(|_, b| b.now() < b.most);
        }
        by.entry(who.to_string()).or_insert_with(|| Bucket::new(self.most, self.per_second)).take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn so_many_at_once_and_then_so_many_a_second() {
        let mut b = Bucket::new(3.0, 1000.0);
        assert_eq!((0..3).filter(|_| b.take()).count(), 3);
        std::thread::sleep(std::time::Duration::from_millis(5));
        assert!(b.take());
        let l = Limits::new(2.0, 0.0);
        assert_eq!([l.take("a"), l.take("a"), l.take("a"), l.take("b")], [true, true, false, true]);
    }
}
