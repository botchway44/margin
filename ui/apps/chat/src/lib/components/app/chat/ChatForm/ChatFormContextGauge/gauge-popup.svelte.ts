// Open state of the phone's context drawer, shared by the gauge key and the drawer: the phone's
// corner key and the drawer live in different DOM subtrees. (Wider screens open the side panel's Context tab instead.)
export const gaugePopup = $state({ open: false });

export function gaugePopupToggle(): void {
	gaugePopup.open = !gaugePopup.open;
}

export function gaugePopupClose(): void {
	gaugePopup.open = false;
}
