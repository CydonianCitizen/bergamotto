use std::cmp::Ordering;

use crate::descriptor::{ActionDescriptor, DragContext};

/// The order of the slices on the wheel.
pub(crate) fn wheel_order(a: &ActionDescriptor, b: &ActionDescriptor) -> Ordering {
    a.sort_order
        .unwrap_or(0)
        .cmp(&b.sort_order.unwrap_or(0))
        .then_with(|| a.label.cmp(&b.label))
        .then_with(|| a.id.cmp(&b.id))
}

pub fn available_actions(
    actions: &[ActionDescriptor],
    context: &DragContext,
) -> Vec<ActionDescriptor> {
    let mut matched: Vec<ActionDescriptor> = actions
        .iter()
        .filter(|action| action.matches(context))
        .cloned()
        .collect();
    matched.sort_by(wheel_order);
    matched
}
