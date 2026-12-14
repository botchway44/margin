export {
	BOX_BORDER,
	FILTER_TOGGLE_ITEM_CLASS,
	FILTER_TRIGGER_CLASS,
	ICON_CLASS_DEFAULT,
	INPUT_CLASSES,
	PANEL_CLOSE_MOBILE_CLASS
} from '@ggml-org/llama-ui/constants';
export { MODEL_BADGE_CLASS, MODEL_VARIANT_BADGE_CLASS } from '@ggml-org/llama-ui/models';

export const PANEL_CLASSES = `
    bg-background
    elevated-control backdrop-blur-lg!
    rounded-t-lg!
`;

export const CHAT_FORM_POPOVER_MAX_HEIGHT = 'max-h-80';
export const DIALOG_SUBMENU_CONTENT = 'w-60';

/** Shape of a chat tab, shared with the breadcrumb items next to the project tabs. */
export const TAB_SURFACE_CLASS =
	'flex h-8 items-center rounded-lg border text-body-sm whitespace-nowrap backdrop-blur-xl';

/** Tab surface at rest: invisible until hovered. */
export const TAB_SURFACE_IDLE_CLASS =
	'border-transparent hover:bg-primary/10 hover:border-border/10 hover:shadow-(--elevation-control)';

/** A round matte glass key (see GlassKey): white glass over the page, a faint hairline, and
 *  matte-key's blur and saturation with its small shadow, so what scrolls under it softens. */
export const GLASS_KEY_CLASS =
	'matte-key flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/20 bg-(--surface-glass) text-accent-foreground outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50';

/** Tab surface of the open tab. */
export const TAB_SURFACE_ACTIVE_CLASS =
	'matte-key bg-muted/60 border-border/10 text-accent-foreground hover:bg-primary/15';






/** Small Tailwind size class for inline icons. */
export const ICON_CLASS_SM = 'size-icon-sm';

/** Extra-small Tailwind size class for inline icons. */
export const ICON_CLASS_XS = 'size-icon-xs';

/** THE hover and keyboard-focus fill of every list row in the app (Home, Scheduled, Updates, Runs, the sidebar's chats, Search). */
export const ROW_FILL_CLASS = 'transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none';

/** The fill while a row is "held": its menu is open, a finger rests on it, or it is selected for a bulk action. */
export const ROW_HELD_CLASS = 'bg-muted/60';

/** Every list row that gets a hover, selected or focus fill: the text and icons sit 12px inside the fill, 44px tall at least. */
export const LIST_ROW_CLASS = `group/row min-h-11 rounded-lg px-3 py-2 ${ROW_FILL_CLASS}`;

/** The same fill on a dense list (the sidebar, the search dialog) that sets its own height and padding. */
export const LIST_ROW_COMPACT_CLASS = `group/row rounded-lg ${ROW_FILL_CLASS}`;

/** The trailing chevron of a row that opens something: it appears on hover and keyboard focus (the row must carry LIST_ROW_CLASS or `group/row`). A touch screen has no hover, so it is not drawn there; the row's words say the same. */
export const ROW_AFFORDANCE_CLASS =
	'shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100 [@media(hover:none)]:hidden';

/** Add to a row's outer wrapper so the fill reaches 12px beyond the content column and the text stays aligned with its neighbours. */
export const LIST_ROW_GUTTER_CLASS = '-mx-3';
