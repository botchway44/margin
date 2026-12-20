---
version: alpha
name: Llama UI - Matte Glass
description: >-
  Llama UI, the design system and components of Llama Chat, the chat client llama-server
  bundles. Neutral and quiet: matte surfaces with faint
  blue-grey hairlines, near-flat fills, and status colours for success, warning, error and info. Tokens come in
  three tiers: primitives, semantic tokens (with a "-dark" twin where dark mode differs) and components. The colors, typography and
  rounded sections are generated from ui/lib/ui/src/lib/styles by `npm run design:tokens` in
  ui/apps/chat; spacing, components and the prose are kept in sync with the CSS by hand.
colors:
  primary: '{colors.action-primary}'
  brand-ink: '#111111'
  brand-light: '#fafafa'
  neutral-0: 'oklch(1 0 0)'
  neutral-25: 'oklch(0.988 0 0)'
  neutral-50: 'oklch(0.985 0 0)'
  neutral-100: 'oklch(0.97 0 0)'
  neutral-150: 'oklch(0.95 0 0)'
  neutral-200: 'oklch(0.922 0 0)'
  neutral-300: 'oklch(0.87 0 0)'
  neutral-400: 'oklch(0.708 0 0)'
  neutral-500: 'oklch(0.556 0 0)'
  neutral-600: 'oklch(0.439 0 0)'
  neutral-700: 'oklch(0.371 0 0)'
  neutral-750: 'oklch(0.29 0 0)'
  neutral-800: 'oklch(0.269 0 0)'
  neutral-900: 'oklch(0.205 0 0)'
  neutral-925: 'oklch(0.16 0 0)'
  neutral-950: 'oklch(0.145 0 0)'
  sand-50: 'oklch(0.965 0.01 80)'
  sand-100: 'oklch(0.936 0.015 81)'
  sand-200: 'oklch(0.89 0.02 80)'
  sand-400: 'oklch(0.72 0.025 76)'
  sand-900: 'oklch(0.272 0.013 72)'
  art-day-sky: 'oklch(0.78 0.075 245)'
  art-night-sky: 'oklch(0.33 0.07 256)'
  art-cinder: 'oklch(0.68 0.18 46)'
  art-cinder-light: 'oklch(0.85 0.065 46)'
  cool-gray-100: 'oklch(0.938 0.004 250)'
  cool-gray-200: 'oklch(0.91 0.005 250)'
  cool-gray-400: 'oklch(0.81 0.01 250)'
  red-450: 'oklch(0.635 0.229 28)'
  red-550: 'oklch(0.588 0.236 28)'
  red-600: 'oklch(0.55 0.22 27)'
  green-450: 'oklch(0.756 0.197 147)'
  green-550: 'oklch(0.669 0.197 147)'
  green-650: 'oklch(0.52 0.17 147)'
  amber-250: 'oklch(0.842 0.165 84)'
  amber-400: 'oklch(0.752 0.157 78)'
  amber-650: 'oklch(0.547 0.116 74)'
  blue-450: 'oklch(0.67 0.173 256)'
  blue-550: 'oklch(0.587 0.177 256)'
  blue-650: 'oklch(0.535 0.177 256)'
  white-a2: 'oklch(1 0 0 / 0.02)'
  white-a4: 'oklch(1 0 0 / 0.04)'
  white-a6: 'oklch(1 0 0 / 0.06)'
  white-a9: 'oklch(1 0 0 / 0.09)'
  white-a12: 'oklch(1 0 0 / 0.12)'
  white-a18: 'oklch(1 0 0 / 0.18)'
  white-a20: 'oklch(1 0 0 / 0.2)'
  white-a30: 'oklch(1 0 0 / 0.3)'
  white-a50: 'oklch(1 0 0 / 0.5)'
  white-a85: 'oklch(1 0 0 / 0.85)'
  black-a3: 'oklch(0 0 0 / 0.03)'
  black-a4: 'oklch(0 0 0 / 0.04)'
  black-a5: 'oklch(0 0 0 / 0.05)'
  black-a6: 'oklch(0 0 0 / 0.06)'
  black-a8: 'oklch(0 0 0 / 0.08)'
  black-a40: 'oklch(0 0 0 / 0.4)'
  black-a55: 'oklch(0 0 0 / 0.55)'
  surface-page: '{colors.neutral-25}'
  surface-muted: '{colors.neutral-100}'
  surface-emphasis: '{colors.neutral-150}'
  surface-selected: '{colors.neutral-150}'
  surface-raised: '{colors.neutral-0}'
  surface-lifted: '{colors.neutral-0}'
  surface-pressed: '{colors.neutral-0}'
  surface-glass: 'oklch(1 0 0 / 0.8)'
  surface-glass-solid: '{colors.neutral-0}'
  surface-code: '{colors.neutral-100}'
  surface-band: '{colors.surface-muted}'
  surface-overlay: '{colors.black-a40}'
  fg-default: '{colors.neutral-950}'
  fg-soft: 'color-mix(in oklch, {colors.fg-default} 70%, transparent)'
  fg-muted: '{colors.neutral-500}'
  fg-on-action: '{colors.neutral-50}'
  fg-on-danger: '{colors.neutral-0}'
  fg-code: '{colors.neutral-950}'
  fg-danger: '{colors.red-600}'
  fg-success: '{colors.green-650}'
  fg-warning: '{colors.amber-650}'
  fg-info: '{colors.blue-650}'
  line-default: '{colors.neutral-300}'
  line-field: '{colors.neutral-200}'
  line-control: '{colors.neutral-300}'
  line-focus: '{colors.neutral-400}'
  line-danger: '{colors.fill-danger}'
  fill-success: '{colors.green-550}'
  fill-warning: '{colors.amber-400}'
  fill-danger: '{colors.red-550}'
  fill-info: '{colors.blue-550}'
  surface-success: 'color-mix(in oklab, {colors.fill-success} 11%, {colors.surface-page})'
  surface-warning: 'color-mix(in oklab, {colors.fill-warning} 11%, {colors.surface-page})'
  surface-danger: 'color-mix(in oklab, {colors.fill-danger} 11%, {colors.surface-page})'
  surface-info: 'color-mix(in oklab, {colors.fill-info} 11%, {colors.surface-page})'
  line-success-soft: 'color-mix(in oklab, {colors.fill-success} 34%, {colors.line-default})'
  line-warning-soft: 'color-mix(in oklab, {colors.fill-warning} 34%, {colors.line-default})'
  line-danger-soft: 'color-mix(in oklab, {colors.fill-danger} 34%, {colors.line-default})'
  line-info-soft: 'color-mix(in oklab, {colors.fill-info} 34%, {colors.line-default})'
  ask-mark: '{colors.blue-550}'
  ask-bubble: '{colors.blue-650}'
  ask-mark-fill: 'color-mix(in oklab, {colors.ask-mark} 12%, transparent)'
  ask-mark-hot-fill: 'color-mix(in oklab, {colors.ask-mark} 22%, transparent)'
  ask-ink-1: '#d4663a'
  ask-ink-2: '#3b6fd8'
  ask-ink-3: '#2f9e5b'
  ask-ink-4: '#7c5cd6'
  ask-ink-5: '#1f9ab0'
  ask-ink-6: '#2b2b2e'
  ask-pill-bg: '#151517'
  ask-pill-edge: '#ffffff1a'
  ask-pill-fg: '#f4f4f5'
  ask-pill-muted: '#a1a1aa'
  ask-pill-hover: '#ffffff14'
  ask-pill-active: '#ffffff29'
  ask-handle: '#3b82f6'
  edge-rest: '{colors.cool-gray-200}'
  edge-focus: '{colors.cool-gray-400}'
  edge-ambient: '{colors.cool-gray-100}'
  edge-raised: '{colors.cool-gray-200}'
  action-primary: '{colors.neutral-900}'
  action-primary-hover: 'color-mix(in oklch, {colors.action-primary} 90%, transparent)'
  action-danger: '{colors.fill-danger}'
  action-danger-hover: 'color-mix(in oklch, {colors.action-danger} 90%, transparent)'
  action-danger-secondary: 'color-mix(in oklch, {colors.fill-danger} 8%, transparent)'
  action-danger-secondary-hover: 'color-mix(in oklch, {colors.fill-danger} 16%, transparent)'
  action-quiet: 'oklch(0.97 0 0 / 0.3)'
  action-quiet-hover: '{colors.neutral-100}'
  action-ghost-hover: 'oklch(0.556 0 0 / 0.1)'
  field-background: '{colors.neutral-0}'
  highlight-inner: '{colors.white-a50}'
  highlight-inverse: '{colors.white-a12}'
  sheen-start: '{colors.white-a20}'
  elevation-ring: '{colors.black-a5}'
  surface-page-dark: '{colors.neutral-925}'
  surface-muted-dark: '{colors.neutral-800}'
  surface-emphasis-dark: '{colors.neutral-750}'
  surface-selected-dark: '{colors.neutral-800}'
  surface-raised-dark: '{colors.neutral-900}'
  surface-lifted-dark: 'oklch(0.371 0 0 / 0.8)'
  surface-pressed-dark: 'oklch(0.985 0 0 / 0.14)'
  surface-glass-dark: 'oklch(0.269 0 0 / 0.75)'
  surface-glass-solid-dark: '{colors.neutral-800}'
  surface-code-dark: '{colors.neutral-900}'
  surface-band-dark: 'color-mix(in oklab, {colors.surface-muted-dark} 30%, {colors.surface-page-dark})'
  fg-default-dark: '{colors.neutral-50}'
  fg-soft-dark: 'color-mix(in oklch, {colors.fg-default-dark} 70%, transparent)'
  fg-muted-dark: '{colors.neutral-400}'
  fg-on-action-dark: '{colors.neutral-900}'
  fg-code-dark: '{colors.neutral-300}'
  fg-danger-dark: '{colors.fill-danger-dark}'
  fg-success-dark: '{colors.fill-success-dark}'
  fg-warning-dark: '{colors.fill-warning-dark}'
  fg-info-dark: '{colors.fill-info-dark}'
  line-default-dark: '{colors.white-a30}'
  line-field-dark: '{colors.white-a30}'
  line-control-dark: '{colors.white-a12}'
  line-focus-dark: '{colors.neutral-500}'
  line-danger-dark: '{colors.fill-danger-dark}'
  fill-success-dark: '{colors.green-450}'
  fill-warning-dark: '{colors.amber-250}'
  fill-danger-dark: '{colors.red-450}'
  fill-info-dark: '{colors.blue-450}'
  surface-success-dark: 'color-mix(in oklab, {colors.fill-success-dark} 16%, {colors.surface-page-dark})'
  surface-warning-dark: 'color-mix(in oklab, {colors.fill-warning-dark} 16%, {colors.surface-page-dark})'
  surface-danger-dark: 'color-mix(in oklab, {colors.fill-danger-dark} 16%, {colors.surface-page-dark})'
  surface-info-dark: 'color-mix(in oklab, {colors.fill-info-dark} 16%, {colors.surface-page-dark})'
  line-success-soft-dark: 'color-mix(in oklab, {colors.fill-success-dark} 38%, {colors.line-default-dark})'
  line-warning-soft-dark: 'color-mix(in oklab, {colors.fill-warning-dark} 38%, {colors.line-default-dark})'
  line-danger-soft-dark: 'color-mix(in oklab, {colors.fill-danger-dark} 38%, {colors.line-default-dark})'
  line-info-soft-dark: 'color-mix(in oklab, {colors.fill-info-dark} 38%, {colors.line-default-dark})'
  ask-mark-dark: '{colors.blue-450}'
  ask-mark-fill-dark: 'color-mix(in oklab, {colors.ask-mark-dark} 16%, transparent)'
  ask-mark-hot-fill-dark: 'color-mix(in oklab, {colors.ask-mark-dark} 28%, transparent)'
  edge-rest-dark: '{colors.white-a6}'
  edge-focus-dark: '{colors.white-a18}'
  edge-ambient-dark: '{colors.white-a4}'
  edge-raised-dark: '{colors.white-a9}'
  action-primary-dark: '{colors.neutral-200}'
  action-primary-hover-dark: 'color-mix(in oklch, {colors.action-primary-dark} 90%, transparent)'
  action-danger-dark: 'color-mix(in oklch, {colors.fill-danger-dark} 58%, transparent)'
  action-danger-hover-dark: 'color-mix(in oklch, {colors.fill-danger-dark} 68%, transparent)'
  action-danger-secondary-dark: 'color-mix(in oklch, {colors.fill-danger-dark} 12%, transparent)'
  action-danger-secondary-hover-dark: 'color-mix(in oklch, {colors.fill-danger-dark} 22%, transparent)'
  action-quiet-dark: 'oklch(0.708 0 0 / 0.15)'
  action-quiet-hover-dark: 'oklch(0.708 0 0 / 0.25)'
  action-ghost-hover-dark: 'oklch(0.708 0 0 / 0.1)'
  field-background-dark: '{colors.white-a9}'
  highlight-inner-dark: '{colors.white-a4}'
  sheen-start-dark: '{colors.white-a2}'
  elevation-ring-dark: '{colors.white-a18}'
typography:
  body:
    fontFamily: 'Llama Sans'
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.5rem
  body-sm:
    fontFamily: 'Llama Sans'
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.25rem
  label:
    fontFamily: 'Llama Sans'
    fontSize: 0.875rem
    fontWeight: 500
    lineHeight: 1.25rem
  label-sm:
    fontFamily: 'Llama Sans'
    fontSize: 0.75rem
    fontWeight: 500
    lineHeight: 1rem
  caption:
    fontFamily: 'Llama Sans'
    fontSize: 0.75rem
    fontWeight: 400
    lineHeight: 1rem
  caption-sm:
    fontFamily: 'Llama Sans'
    fontSize: 0.625rem
    fontWeight: 400
    lineHeight: 0.875rem
  title:
    fontFamily: 'Llama Sans'
    fontSize: 1.125rem
    fontWeight: 600
    lineHeight: 1.75rem
  heading:
    fontFamily: 'Llama Sans'
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 2rem
  display:
    fontFamily: 'Llama Sans'
    fontSize: 1.875rem
    fontWeight: 600
    lineHeight: 2.25rem
  code:
    fontFamily: 'Llama Mono'
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.25rem
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  2xl: 16px
  3xl: 24px
  4xl: 32px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
components:
  chat-form:
    backgroundColor: '#f9f9f9'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.3xl}'
    typography: '{typography.body}'
  chat-form-dark:
    backgroundColor: '#202020'
    textColor: '{colors.fg-default-dark}'
  chat-form-placeholder:
    textColor: '{colors.fg-muted}'
  chat-form-placeholder-dark:
    textColor: '{colors.fg-muted-dark}'
  chat-form-edge:
    backgroundColor: '{colors.edge-rest}'
  chat-form-edge-dark:
    backgroundColor: '{colors.edge-rest-dark}'
  chat-form-edge-focus:
    backgroundColor: '{colors.edge-focus}'
  chat-form-edge-focus-dark:
    backgroundColor: '{colors.edge-focus-dark}'
  card:
    backgroundColor: '#f9f9f9'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.xl}'
    padding: '24px'
  card-dark:
    backgroundColor: '#202020'
    textColor: '{colors.fg-default-dark}'
  card-edge:
    backgroundColor: '{colors.edge-rest}'
  card-edge-dark:
    backgroundColor: '{colors.edge-rest-dark}'
  sidebar:
    backgroundColor: '#f9f9f9'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.2xl}'
  sidebar-dark:
    backgroundColor: '#1c1c1c'
    textColor: '{colors.fg-default-dark}'
  sidebar-edge:
    backgroundColor: '{colors.edge-ambient}'
  sidebar-edge-dark:
    backgroundColor: '{colors.edge-ambient-dark}'
  inset-group:
    backgroundColor: 'oklch(1 0 0 / 0.85)'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.xl}'
  inset-group-dark:
    backgroundColor: 'oklch(0.985 0 0 / 0.03)'
    textColor: '{colors.fg-default-dark}'
  inset-group-edge:
    backgroundColor: '{colors.edge-ambient}'
  inset-group-edge-dark:
    backgroundColor: '{colors.edge-ambient-dark}'
  selected-row:
    backgroundColor: 'oklch(0.145 0 0 / 0.05)'
    textColor: '{colors.fg-default}'
  selected-row-dark:
    backgroundColor: 'oklch(0.985 0 0 / 0.05)'
    textColor: '{colors.fg-default-dark}'
  user-bubble:
    backgroundColor: '#f3f3f3'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.2xl}'
    typography: '{typography.body}'
  user-bubble-dark:
    backgroundColor: '#181818'
    textColor: '{colors.fg-default-dark}'
  user-bubble-edge:
    backgroundColor: '{colors.edge-ambient}'
  user-bubble-edge-dark:
    backgroundColor: '{colors.edge-ambient-dark}'
  floating-panel:
    backgroundColor: '#ffffff'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.lg}'
    typography: '{typography.body-sm}'
  floating-panel-dark:
    backgroundColor: '#161616'
    textColor: '{colors.fg-default-dark}'
  floating-panel-edge:
    backgroundColor: '{colors.edge-raised}'
  floating-panel-edge-dark:
    backgroundColor: '{colors.edge-raised-dark}'
  floating-panel-rim:
    backgroundColor: '{colors.highlight-inner}'
  floating-panel-rim-dark:
    backgroundColor: '{colors.highlight-inner-dark}'
  dialog:
    backgroundColor: '#ffffff'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.lg}'
  dialog-dark:
    backgroundColor: '#0d0d0d'
    textColor: '{colors.fg-default-dark}'
  tooltip:
    backgroundColor: '{colors.action-primary}'
    textColor: '{colors.fg-on-action}'
    rounded: '{rounded.md}'
    typography: '{typography.caption}'
  tooltip-dark:
    backgroundColor: '{colors.action-primary-dark}'
    textColor: '{colors.fg-on-action-dark}'
  button-primary:
    backgroundColor: '{colors.action-primary}'
    textColor: '{colors.fg-on-action}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  button-primary-dark:
    backgroundColor: '{colors.action-primary-dark}'
    textColor: '{colors.fg-on-action-dark}'
  button-primary-hover:
    backgroundColor: '#2e2e2e'
    textColor: '{colors.fg-on-action}'
  button-primary-hover-dark:
    backgroundColor: '#cfcfcf'
    textColor: '{colors.fg-on-action-dark}'
  button-secondary:
    backgroundColor: '#f9f9f9'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  button-secondary-dark:
    backgroundColor: '#202020'
    textColor: '{colors.fg-default-dark}'
  button-secondary-hover:
    backgroundColor: '#f7f7f7'
    textColor: '{colors.fg-default}'
  button-secondary-hover-dark:
    backgroundColor: '{colors.surface-muted-dark}'
    textColor: '{colors.fg-default-dark}'
  button-secondary-border:
    backgroundColor: 'oklch(0.87 0 0 / 0.3)'
  button-secondary-border-dark:
    backgroundColor: 'oklch(1 0 0 / 0.06)'
  button-tertiary:
    backgroundColor: '#fcfcfc'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  button-tertiary-dark:
    backgroundColor: '#232323'
    textColor: '{colors.fg-default-dark}'
  button-tertiary-hover:
    backgroundColor: '{colors.action-quiet-hover}'
    textColor: '{colors.fg-default}'
  button-tertiary-hover-dark:
    backgroundColor: '#323232'
    textColor: '{colors.fg-default-dark}'
  button-tertiary-border:
    backgroundColor: '{colors.surface-muted}'
  button-tertiary-border-dark:
    backgroundColor: '{colors.surface-muted-dark}'
  button-outline:
    backgroundColor: '{colors.field-background}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  button-outline-dark:
    backgroundColor: '#232323'
    textColor: '{colors.fg-default-dark}'
  button-outline-border:
    backgroundColor: '{colors.line-control}'
  button-outline-border-dark:
    backgroundColor: '{colors.line-control-dark}'
  button-outline-hover:
    backgroundColor: '#f1f1f1'
    textColor: '{colors.fg-default}'
  button-outline-hover-dark:
    backgroundColor: '#1c1c1c'
    textColor: '{colors.fg-default-dark}'
  button-ghost:
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
  button-ghost-dark:
    textColor: '{colors.fg-default-dark}'
  button-ghost-hover:
    backgroundColor: '#f1f1f1'
    textColor: '{colors.fg-default}'
  button-ghost-hover-dark:
    backgroundColor: '#1c1c1c'
    textColor: '{colors.fg-default-dark}'
  button-destructive:
    backgroundColor: '{colors.action-danger}'
    textColor: '{colors.fg-on-danger}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  button-destructive-dark:
    backgroundColor: '#952420'
    textColor: '{colors.fg-on-danger}'
  button-destructive-hover:
    backgroundColor: '#ea262d'
    textColor: '{colors.fg-on-danger}'
  button-destructive-hover-dark:
    backgroundColor: '#ac2824'
    textColor: '{colors.fg-on-danger}'
  toggle-on:
    backgroundColor: '{colors.surface-selected}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '36px'
  toggle-on-dark:
    backgroundColor: '{colors.surface-selected-dark}'
    textColor: '{colors.fg-default-dark}'
  toggle-hover:
    backgroundColor: '#f1f1f1'
    textColor: '{colors.fg-default}'
  toggle-hover-dark:
    backgroundColor: '#1c1c1c'
    textColor: '{colors.fg-default-dark}'
  toggle-group:
    backgroundColor: '#f9f9f9'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
    height: '32px'
  toggle-group-dark:
    backgroundColor: '#202020'
    textColor: '{colors.fg-default-dark}'
  toggle-group-border:
    backgroundColor: 'oklch(0.87 0 0 / 0.3)'
  toggle-group-border-dark:
    backgroundColor: 'oklch(1 0 0 / 0.06)'
  toggle-group-seam:
    backgroundColor: '{colors.line-control}'
  toggle-group-seam-dark:
    backgroundColor: '{colors.line-control-dark}'
  toggle-group-key-muted:
    backgroundColor: '{colors.surface-muted}'
    textColor: 'oklch(0.145 0 0 / 0.7)'
  toggle-group-key-muted-dark:
    backgroundColor: '{colors.surface-muted-dark}'
    textColor: 'oklch(0.985 0 0 / 0.7)'
  toggle-group-key-on:
    backgroundColor: '{colors.surface-pressed}'
    textColor: '{colors.fg-default}'
  toggle-group-key-on-dark:
    backgroundColor: '#2e2e2e'
    textColor: '{colors.fg-default-dark}'
  tabs-list:
    backgroundColor: '{colors.surface-muted}'
    rounded: '{rounded.lg}'
    height: '36px'
    padding: '2px'
  tabs-list-dark:
    backgroundColor: '{colors.surface-muted-dark}'
  tabs-trigger:
    backgroundColor: '{colors.surface-muted}'
    textColor: 'oklch(0.145 0 0 / 0.7)'
    rounded: '{rounded.md}'
    typography: '{typography.label}'
  tabs-trigger-dark:
    backgroundColor: '{colors.surface-muted-dark}'
    textColor: 'oklch(0.985 0 0 / 0.7)'
  tabs-trigger-active:
    backgroundColor: '{colors.surface-lifted}'
    textColor: '{colors.fg-default}'
  tabs-trigger-active-dark:
    backgroundColor: '#363636'
    textColor: '{colors.fg-default-dark}'
  switch-track:
    backgroundColor: '{colors.surface-muted}'
    rounded: '{rounded.full}'
    height: '18px'
    width: '32px'
  switch-track-dark:
    backgroundColor: '{colors.surface-muted-dark}'
  switch-track-on:
    backgroundColor: '{colors.action-primary}'
  switch-track-on-dark:
    backgroundColor: '{colors.action-primary-dark}'
  switch-thumb:
    backgroundColor: '{colors.surface-lifted}'
    rounded: '{rounded.full}'
    size: '16px'
  switch-thumb-dark:
    backgroundColor: '{colors.surface-lifted-dark}'
  switch-thumb-on:
    backgroundColor: '{colors.surface-lifted}'
  switch-thumb-on-dark:
    backgroundColor: '{colors.surface-raised-dark}'
  copy-feedback:
    backgroundColor: '{colors.surface-page}'
    textColor: '{colors.fg-success}'
  copy-feedback-dark:
    backgroundColor: '{colors.surface-page-dark}'
    textColor: '{colors.fg-success-dark}'
  input:
    backgroundColor: '{colors.field-background}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.body-sm}'
    height: '36px'
  input-dark:
    backgroundColor: '#232323'
    textColor: '{colors.fg-default-dark}'
  input-placeholder:
    textColor: '{colors.fg-muted}'
  input-placeholder-dark:
    textColor: '{colors.fg-muted-dark}'
  input-border:
    backgroundColor: '{colors.line-field}'
  input-border-dark:
    backgroundColor: '{colors.line-field-dark}'
  input-border-focus:
    backgroundColor: '{colors.line-focus}'
  input-border-focus-dark:
    backgroundColor: '{colors.line-focus-dark}'
  input-border-invalid:
    backgroundColor: '{colors.line-danger}'
  input-border-invalid-dark:
    backgroundColor: '{colors.line-danger-dark}'
  badge-default:
    backgroundColor: '{colors.action-primary}'
    textColor: '{colors.fg-on-action}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
    padding: '2px 8px'
  badge-default-dark:
    backgroundColor: '{colors.action-primary-dark}'
    textColor: '{colors.fg-on-action-dark}'
  badge-secondary:
    backgroundColor: '#dadada'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-secondary-dark:
    backgroundColor: '#252525'
    textColor: '{colors.fg-default-dark}'
  badge-outline:
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-outline-dark:
    textColor: '{colors.fg-default-dark}'
  badge-outline-border:
    backgroundColor: '{colors.line-default}'
  badge-outline-border-dark:
    backgroundColor: '{colors.line-default-dark}'
  badge-destructive:
    backgroundColor: '{colors.action-danger}'
    textColor: '{colors.fg-on-danger}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-destructive-dark:
    backgroundColor: '#952420'
    textColor: '{colors.fg-on-danger}'
  badge-success:
    backgroundColor: '{colors.surface-success}'
    textColor: '{colors.fg-success}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-success-dark:
    backgroundColor: '{colors.surface-success-dark}'
    textColor: '{colors.fg-success-dark}'
  badge-warning:
    backgroundColor: '{colors.surface-warning}'
    textColor: '{colors.fg-warning}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-warning-dark:
    backgroundColor: '{colors.surface-warning-dark}'
    textColor: '{colors.fg-warning-dark}'
  badge-danger:
    backgroundColor: '{colors.surface-danger}'
    textColor: '{colors.fg-danger}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-danger-dark:
    backgroundColor: '{colors.surface-danger-dark}'
    textColor: '{colors.fg-danger-dark}'
  badge-info:
    backgroundColor: '{colors.surface-info}'
    textColor: '{colors.fg-info}'
    rounded: '{rounded.md}'
    typography: '{typography.label-sm}'
  badge-info-dark:
    backgroundColor: '{colors.surface-info-dark}'
    textColor: '{colors.fg-info-dark}'
  code-block:
    backgroundColor: '{colors.surface-code}'
    textColor: '{colors.fg-code}'
    rounded: '{rounded.lg}'
    typography: '{typography.code}'
  code-block-dark:
    backgroundColor: '{colors.surface-code-dark}'
    textColor: '{colors.fg-code-dark}'
  dialog-overlay:
    backgroundColor: '{colors.surface-overlay}'
  list-row-selected:
    backgroundColor: '{colors.surface-selected}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
  list-row-selected-dark:
    backgroundColor: '{colors.surface-selected-dark}'
    textColor: '{colors.fg-default-dark}'
  panel-muted:
    backgroundColor: '{colors.surface-muted}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.lg}'
  panel-muted-dark:
    backgroundColor: '{colors.surface-muted-dark}'
    textColor: '{colors.fg-default-dark}'
  chip-emphasis:
    backgroundColor: '{colors.surface-emphasis}'
    textColor: '{colors.fg-default}'
    rounded: '{rounded.md}'
  chip-emphasis-dark:
    backgroundColor: '{colors.surface-emphasis-dark}'
    textColor: '{colors.fg-default-dark}'
  page:
    backgroundColor: '{colors.surface-page}'
    textColor: '{colors.fg-default}'
  page-dark:
    backgroundColor: '{colors.surface-page-dark}'
    textColor: '{colors.fg-default-dark}'
  glass-highlight:
    backgroundColor: '{colors.highlight-inner}'
  glass-highlight-dark:
    backgroundColor: '{colors.highlight-inner-dark}'
  tooltip-highlight:
    backgroundColor: '{colors.highlight-inverse}'
  user-bubble-sheen:
    backgroundColor: '{colors.sheen-start}'
  user-bubble-sheen-dark:
    backgroundColor: '{colors.sheen-start-dark}'
  status-lamp-danger:
    backgroundColor: '{colors.fill-danger}'
    rounded: '{rounded.full}'
    size: '8px'
  status-lamp-warning:
    backgroundColor: '{colors.fill-warning}'
    rounded: '{rounded.full}'
    size: '8px'
  status-lamp-success:
    backgroundColor: '{colors.fill-success}'
    rounded: '{rounded.full}'
    size: '8px'
---

## In short

The rules most changes need. The sections below hold the reasons and win where this list is too short. Use what is here before adding a token, size or component; if something is missing, add it here first.

- **Components:** take base components from Llama UI (`@ggml-org/llama-ui/ui/<name>`); build a new one only if none fits. Style through variants (`variant="outline"`, `size="sm"`), not class overrides.
- **Colour:** greys build the UI; colour is for meaning only (status, destructive actions, focus). Neutrals use shadcn names (`bg-background`, `bg-muted`, `bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`). Status uses `bg-surface-*`, `bg-fill-*`, `text-fg-*` and `border-line-*-soft` of `success`, `warning`, `danger`, `info`. Any other semantic token: `bg-(--surface-lifted)`. In CSS, `var(--surface-page)`. No Tailwind palette classes, no hex.
- **Type:** Llama Sans, and Llama Mono for code, through roles: `text-body` (16px) for chat messages and input, `text-body-sm` (14px) for most text, `text-label` (14px, medium) for buttons and labels, `text-label-sm` and `text-caption` (12px) for badges and hints, `text-caption-sm` (10px) for tags and counts, `text-title` (18px), `text-heading` (24px), `text-display` (30px). Never `text-sm`, `text-xs` or a size in brackets.
- **Shape:** one corner scale, `rounded-sm` to `rounded-4xl`: `rounded-md` (8px) controls, fields, badges; `rounded-lg` (10px) menus, dialogs; `rounded-xl` (14px) cards; `rounded-2xl` (16px) and `rounded-3xl` (24px) larger surfaces; `rounded-full` pills, avatars, lamps.
- **Sizes:** Tailwind's 4px scale. Icons are Lucide, `size-icon-md` (16px), or `size-icon-sm` (14px) in compact controls. Controls are `h-control-sm|md|lg` (32, 36, 40px).
- **Sharing:** anything that shares out of the app uses one icon, Lucide's `Share` (`SHARE_ICON`). Never `Share2`.
- **Surfaces:** one surface utility per element (`card-surface`, `matte-float`, `matte-key`, `matte-well`), never raw `shadow-*`, `border-*` and `backdrop-blur-*` combinations.
- **Tokens:** read a semantic token directly. A component token is only for a value the component decides itself. A value that follows from another token is mixed from it.
- **No arbitrary values** (`text-[11px]`, `p-[7px]`, `z-[20]`): pick the nearest scale value (`z-20`, `max-w-4/5`). Brackets only for what no scale holds: a `calc()`, a grid template, a transition list.
- **Motion:** `ease-out-quint` for what enters or answers a press, `ease-sheet` for a sheet or page that slides.
- **Phones:** every dialog is full screen; only alerts stay small and centred.
- **The conversation is the loudest thing on screen;** everything around it stays quiet.

## Overview

**Llama UI** is the design system and component library this file describes. **Llama Chat**, built from it, is the local, private chat client that llama-server bundles; the native Llama apps open it in their own window. It should feel calm and tool-like: neutral greys, space, and surfaces like frosted matte glass. Depth comes from a faint hairline edge and soft shadows, never strong gradients. **A surface that floats over text (dialog, popover, menu, card, toast, sticky bar, header) is always solid**: a translucent fill or blur lets the text beneath bleed through (`tests/unit/floating-surface-guard.test.ts` fails when one comes back). Colour is reserved for meaning: status, destructive actions, and the content itself.

Three layers sit between a person and a model: the **model** (a GGUF file), the **service** (llama.cpp and llama-server) and the **application** (harness, UI, UX). The harness is its own headless package, Llama Harness (`@ggml-org/llama-harness`), next to Llama UI (`@ggml-org/llama-ui`). Running all three locally is the point: people choose their model and keep their conversations and traces, so the UI never assumes a cloud account or hides which model runs. A server can be shared by a family, team or community, so the UI makes clear which server a model runs on.

Principles, as rules:

- **Function first.** Every element takes its measurements from a shared role (control height, corner, icon size, type role); never give one component its own.
- **Simple by default, deep on request.** The first screen offers a suggested model and sensible defaults; advanced settings (sampling, penalties, system prompts, recipes) sit behind a disclosure. Prefer plain words to GGUF, quantization or speculative decoding, and explain a term where it must appear.
- **The content is the loudest thing.**
- **Colour has one job.** Status colours show status only; art colours and cinder are for artwork and the odd brand detail, never controls.
- **Recognisable, easy to change.** Keep the character in the icon, type and one accent, so an app built on Llama UI can restyle it through semantic and component tokens alone.
- **Design lives in code.** The CSS is the source of truth; prefer generated or derived values to hand-tuned ones, and record the reason next to the value. Content pages are Markdown with Svelte components, as `.svx` (see `AGENTS.md`).
- **Reuse before adding.** An existing role before a new token, an existing component before a new one.

Tokens come in three tiers, each in its own file under `ui/lib/ui/src/lib/styles/tokens/`:

1. **Primitives** (`primitives.css`): raw colours named by what they are (`neutral-900`, `red-550`, `white-a30`). Only semantic tokens point at them. Sizes are not primitives: a role holds its own value, and spacing is Tailwind's 4px grid.
2. **Semantic tokens** (`semantic.css`): named by purpose (`surface-glass`, `fg-muted`, `line-field`, `edge-focus`, `action-primary`, `fill-warning`), and the only tier that changes between light and dark. Each is a pick (names a primitive per theme) or a derivation (mixed from another semantic token by a fixed rule, so it follows it through every theme):
   - soft text is the text colour at 70% (`fg-soft`); a hover fill is the fill at 90%;
   - a status surface is its fill mixed into the page, and a status line its fill mixed into the default line (11% and 34% in light, 16% and 38% in dark);
   - a dark shadow is the light one, `elevation-strength` (1 in light, 5 in dark) times as dense;
   - the middle of a matte edge is its side at two thirds; a lamp's rim and glyph are its fill mixed 30% towards white and towards black (`surfaces.css`).

   Type, icon size and control height roles live here too, as Tailwind utilities. Corners are Tailwind's `rounded-sm` to `rounded-4xl`, computed from `--radius` in `theme.css`. shadcn colour names exist as Tailwind utilities only, each mapped to a semantic token in `theme.css`.
3. **Component tokens** (`components.css`): only what a component decides itself, named `[component]-[variant]-[property]-[state]` (`button-secondary-background-hover`). A component that takes a semantic token as is reads it directly and gets no alias.

The front matter's `colors`, `typography` and `rounded` are generated by `npm run design:tokens` in `ui/apps/chat`, and CI fails when they are stale (`npm run check:design`): change the CSS and run it, never edit them here. `spacing`, `components` and the prose are written by hand; when they disagree with the CSS, the CSS wins. Storybook shows every tier under **Llama UI › Foundations › Colors**.

Light mode is the base. A semantic token that differs in dark mode has a `-dark` twin here; components list a `-dark` entry where their colours change. Translucent component fills are given as they render over the page, so contrast checks see the real colour.

## Colors

The palette is achromatic. Hue appears only in the hairline edges (cool grey, hue 250) and in status colours: green success, amber warning, red error, blue info. Each status has one root colour, its fill (`fill-*`), and everything in that status derives from it (soft surface and line, invalid-field border, lamp). There is one red: the danger button and solid danger badge are the fill itself (`action-danger`), solid in light and frosted translucent glass in dark (58% of the fill). Never style a danger control with its own red (`bg-destructive`, `bg-red-500`): use the `destructive` variant (`AlertDialog.Action` takes it too) or status tokens. Cinder (`art-cinder`, `oklch(0.68 0.18 46)`, #ee6c1e) is the brand's one accent orange, for the logotype, brand pages and artwork, never the UI. Sand (`sand-50` to `sand-900`) is the warm neutral for communications; the UI stays on greys.

Backgrounds stay neutral everywhere: colour only where it serves a purpose, functional (status, selection, focus) or creative (a shape, a numeral, an illustration). Artwork takes colours from greys, sand and the `art-*` primitives (day sky, night sky, cinder), never from status colours, never red. Light mode sets white panels, fields and keys on a faint grey page (`neutral-25`); dark mode shares the palette, buttons, fields, badges and shadows.

- **Surfaces:** `surface-page`, `-muted` (quiet panels), `-emphasis` and `-selected` (hover or selected rows), `-raised` (menus, dialogs), `-lifted` (selection raised on a recessed track), `-pressed`, `-glass` (translucent matte fill), `-code`, `-overlay` (behind dialogs).
- **Foreground:** `fg-default`, `fg-muted`, `fg-soft` (70%, for an unpicked option), `fg-on-action`, `fg-on-danger`, `fg-code`, `fg-danger`, `fg-success` (e.g. a copied check), `fg-warning`, `fg-info`.
- **Lines:** `line-default` dividers, `line-control` outlined controls, `line-field` inputs, `line-focus`, `line-danger`.
- **Edges:** hairlines of matte surfaces, darker at the sides: `edge-rest`, `edge-focus`, `edge-ambient` (large quiet containers and the user bubble), `edge-raised` (floating panels).
- **Actions:** `action-primary` (near black in light, near white in dark), `action-danger`, each with hover; `action-ghost-hover`.
- **Status fills and surfaces:** `fill-*` is each status at its brightest, for dots, lamps and small solid marks. `surface-*` and `line-*-soft` are soft tints for alerts and soft badges (pills with a dot in the status fill), mixed in oklab. Text uses `fg-*` (4.5:1 on the soft surfaces).
- **Ask marks:** `ask-mark`, `ask-mark-fill`, `ask-mark-hot-fill` draw the dashed outline and pale fill, and `ask-bubble` (blue-650: white digits reach 5:1, only 3:1 on blue-450) fills the numbered bubble of a thing selected to ask about. The one blue outside status (maintainer, 2026-12-14, "use this"); not `fill-info`, used nowhere else.
- **Lamps:** a lamp adds a lighter rim and darker glyph mixed from its fill. Known gap: the glyph on the red lamp reaches about 2:1 and on the green about 3.2:1, below WCAG AA, so the lamp colour is never the only signal; pair it with a label or tooltip.

## Typography

Llama Sans for all text, headings included (system sans-serif fallback), and Llama Mono for code (system monospace fallback). Llama Sans is one variable font with an optical size axis set by the browser from the font-size (16px gets UI spacing, 36px and up the tighter Display setting, under 16px a looser Small one); nothing needs choosing per element, and you pin a point only to show it (`font-variation-settings: 'opsz' 16`). Its line box is 1.25 at every size; large headings set `line-height: 1.15` themselves. Llama Mono keeps every character, ligatures included, in one cell. Roles fix size and line height together, and weight for labels and headings:

- `body` (16/24): chat messages and input. `body-sm` (14/20): most text, fields, lists.
- `label` (14/20, 500): buttons and field labels. `label-sm` (12/16, 500): badges, compact labels.
- `caption` (12/16): tooltips, hints, metadata. `caption-sm` (10/14): tags, compact badges, counts.
- `title` (18/28, 600) and `heading` (24/32, 600): rare headings. `display` (30/36, 600): the biggest headline, such as the new-chat greeting.

Body and caption take the weight around them; add a weight class otherwise (`text-body-sm font-semibold`). The roles are the whole scale. On a phone a row that needs larger text takes the next role up (`text-body-sm max-md:text-body`). When a component lets callers override the size, keep an explicit weight beside the role (`text-label font-medium`). Chat form placeholders are engraved (the `engraved` utility): a 1px highlight below in light mode, a 1px shadow above in dark.

## Layout

A 4px grid. Gaps of 4 to 12px inside controls and lists, 16 to 32px between sections. Controls are 32, 36 or 40px tall; icons 12, 14, 16 or 20px (`size-icon-xs` to `size-icon-lg`), 16px in buttons, toggles and menu items. Square boxes use `size-N`, never `h-N w-N`. The chat column has a generous bottom offset so the floating chat form never covers the last message. The desktop sidebar is 18rem, resizable, collapsing to a 3rem strip.

### Safe areas

The page runs under the status bar and over the home indicator (`viewport-fit=cover`). Insets are `--safe-area-top` and `--safe-area-bottom` (0 where none). Anything pinned to a screen edge clears them with the utilities in `src/lib/styles/safe-area.css` (`pt-safe`, `pb-safe`, `pt-safe-N`, `pb-safe-N`, `top-safe-N`, `bottom-safe-N`), never a hand-written `calc()`. `pt-(--page-top)` starts a titled page below the phone's corner controls; `top-(--corner-control-top)`, `bottom-(--corner-control-bottom)` and `right-(--corner-control-side)` place the corner controls.

**Corners in the installed app.** The status bar and home indicator already set the screen's top and bottom apart, so a corner control adds no usual gap on top of them. At the top it sits just below the status bar (inset plus 0.25rem). At the bottom the indicator is a short middle bar and the corners beside it are free, so a bottom corner action ignores the inset; its gaps from bottom and side are always equal, 1.75rem (`--corner-control-bottom` is defined from `--corner-control-side`), keeping a 56px key about concentric with an iPhone's screen corner. Only what spans the bottom middle, like a sheet's last row, clears the inset. In a browser tab the top keeps 1rem and the bottom 1.75rem beyond the insets.

A control inside a padded box needs its own `top-safe-N`: absolute positions ignore padding. Every phone route has the root layout's `status-bar-fade`; what covers the whole screen (the expanded chat form) hides it. Check pinned content with the insets simulated (Storybook's Safe areas page), since they are 0 in a desktop browser.

## Elevation & Depth

Depth comes from the matte utilities in `ui/lib/ui/src/lib/styles/surfaces.css`. Pick the one matching the surface's role; do not combine raw shadows.

- **`matte-glass`:** large resting surfaces: translucent fill with backdrop blur, inner highlight, soft shadow and a 1px hairline darker at the sides (a masked `::before`, so it never tints the fill). `chat-form-surface`, `card-surface`, `sidebar-surface` and `inset-group-surface` point its slot variables at one component's tokens.
- **`matte-float`** and **`matte-float-modal`:** menus, popovers, select lists, hover cards, drawers, dialogs. A SOLID panel (no transparency, no blur), faint edge, rim and deeper shadow. The edge is a hairline ring baked into the shadow (`edge-raised`); the 1px border is the rim, with the inner highlight right inside the ring (an inset-shadow rim would draw a double edge). Dialogs are solid white in light (translucent white turns grey over the dimmed page) and the page colour in dark.
- **`matte-key`:** buttons, selects, toggles, tabs: a light blur, a fill barely lighter at the top (`--key-sheen`) and a small drop shadow. It never changes the button colour and draws no rim, since every such control has a border.
- **`matte-key-solid`:** primary and danger buttons: fainter sheen, an even 1px hairline in a shade of the fill drawn inside (`--key-edge`). The danger key stays matte glass (`--button-danger-sheen`), a frosted translucent red in dark with a soft red edge, never a lighter rim.
- **`elevated-control|surface|raised`:** cards, floating bars, thumbnails: an elevation token with a hairline ring (`--elevation-ring`) as its last layer. They replace a border plus a shadow; never add a border.
- **`matte-well`:** inputs, textareas, checkboxes: a shallow inset shade. **`matte-sheen`** and **`matte-sheen-solid`:** the user bubble and badges. **`status-lamp`** and **`matte-orb`** (`orb-danger|warning|success`): status dots and the recording button; near-flat, even hairline, no glow.

Elevation tokens: `elevation-surface` (about 20px reach, also tooltips), `-raised` (about 38px), `-control` (tight, 4px at most, so controls sit close to the page), `-inset`, `-pressed`, `-soft` (chat form), `-faint` (user bubble), `-key` (the chat form's keys: a 0.5px hairline and a 1px drop, since the control elevation blends into the white form). Shadows are smooth stacks (each layer about twice the offset and blur and fainter, far ones pulled in with negative spread) so they fade instead of ending in an edge. They are the only shadows: Tailwind's `shadow-xs` to `shadow-2xl` are built the same way in `tokens/semantic.css`. Dark deepens the same stacks. Every button carries `elevation-control`; a ghost button only while hovered. Overlays behind dialogs are `surface-overlay` with a 2px blur.

## Shapes

One corner scale computed from a single base radius (`--radius`, 10px, in `theme.css`), so changing the base moves every corner: `sm` (6px) small marks and chips, `md` (8px) buttons, fields, badges, `lg` (10px) menus and dialogs, `xl` (14px) cards, `2xl` (16px) sidebar and message bubbles, `3xl` (24px) the chat form, `4xl` (32px) the chat form on small screens. Status lamps, avatars and the round icon buttons in the chat form are fully round.

## Brand

- **Logo:** the llama.cpp mark, one inline SVG (`Logo`) in the current text colour, so it follows the theme; `--size` 1rem by default. Colour it with a text token, never a raw colour.
- **App icons:** the mark in `#111111` on white, or `#fafafa` on `#111111` in dark (`FAVICON_COLORS`, `THEME_COLORS`); favicon margin 4% (`FAVICON_PADDING`); maskable and Apple touch icons white squares with the logo at 67% (inside the 80% maskable safe zone); PWA icons white circles at 57% (`make-icons-circular.js`). **Splash screens:** white or `#111111`, logo at 24% of the shorter side (`SPLASH_PADDING`).
- Icons and splash screens in `static/` are output of `npm run build-pwa-assets` from `logo.svg`; change the source or constants, never the generated files.

## Components

- **Buttons:** `default` (solid primary, also chat submit), `secondary` (matte glass, also Stop and Skip reasoning), `tertiary` (faint tint, quieter than secondary), `outline` (input fill, `line-control` border, secondary actions in dialogs and forms), `ghost` (no fill until hovered), `destructive` (red, irreversible). All but ghost carry `matte-key`. Sizes sm 32, default 36, lg 40px, plus square icon sizes.
- **Badges:** `default`, `secondary`, `outline`, `destructive`, plus soft status badges `success`, `warning`, `danger`, `info`. **Toggles** match buttons' corners, type, heights and icon size (plus `icon-sm|icon|icon-lg`); pressed takes `surface-selected`. **Button groups** share one shadow, drawn by the group, and one border per seam.
- **Selection on a track:** a choice that moves along a track is a recessed track (`surface-muted`, `elevation-inset`) with a raised chip (`surface-lifted`, `elevation-control`) and `fg-soft` unselected options; never a row of outlined buttons. Tabs (and a `line` variant) and the switch use the same track. The chip slides in 300ms on a plain ease-out, stretching at most 5%; with reduced motion it jumps.
- **Toggle groups:** a row of keys, not a track: a secondary button with `line-control` seams. A pressed key turns white (`surface-pressed`) and sinks under `elevation-pressed`; the others grey out and mute their labels.
- **Chat form:** one `chat-form-surface` (muted grey at 60% light, 75% dark). **User bubble:** primary at 5% with `matte-sheen` and `edge-ambient`, no visible border. **Sidebar:** `sidebar-surface`, muted fill at 60% on the page colour, solid with no backdrop blur (it flickers over scrolling), plain `shadow-md` on small screens.
- **Inset groups:** `inset-group-surface` gathers rows inside a glass panel (sidebar footer) instead of rules: `surface-raised` at 85% in light, a 3% text tint in dark, ambient edge, a faint wide shade only. No tight contact shadow or solid border (they make a button), no inset shade (makes a field), no blur (a second blur visibly lightens the group).
- **Inset lists and sheets:** a phone's sheets list options the native way: `inset-list`, `inset-list-row` (3rem, tappable as a whole), `inset-list-row-body` (its top border is the divider), `inset-list-title` and `-caption`; in a drawer groups take `--sheet-group-radius` (1.25rem); the close or back key is `sheet-key`. Build with `InsetList`, `InsetListRow`, `InsetListSplitRow`, `SheetHeader`, `SheetPages` (`@ggml-org/llama-ui/app/sheets`).
- **Selected rows:** `selected-row-surface` marks the row a sidebar list is on: a 5% text tint under hover's 10%.
- **Fields:** `matte-well`, a 1px `line-field` outline and the 3px focus ring. **Floating panels:** menus, popovers, select lists, hover cards, drawers use `matte-float`; dialogs `matte-float-modal`. **Tooltips:** the inverse of the page.
- **Chat header on phones:** the title and, under it, the working directory (tap to open the picker, a drawer) between the menu key and context gauge; a new chat has no header yet and offers "Set working directory" in the + menu.
- **Dialogs on phones:** below `md` every dialog is full screen; the shared `Dialog.Content` does it, so a dialog sets only its desktop size, and its transparent top and bottom borders take the inset heights. A dialog drawing its own full-screen content uses `pt-safe`, `pb-safe`, `top-safe-N`. Alerts (`AlertDialog`) stay small and centred. A place the sidebar opens (Settings, MCP Servers, Servers) is a page at its own route on a phone (`#/settings`, `#/mcp-servers`, `#/servers`) and a dialog on desktop and tablet.
- **Glass keys:** a round key floating over the page (phone corner keys, the key back to a chat's bottom) is a `GlassKey` (`GLASS_KEY_CLASS`): `surface-glass`, `line-default` hairline, `matte-key`'s blur and shadow; 40px at corners, 36px over the page. Don't rebuild one from a ghost `Button` (its own blur overrides `matte-key`'s).
- **A page's main action on phones:** below `md` the adding action (New project, New prompt) leaves the header for a `FloatingActionButton`: a round 56px primary `+` key, bottom-right 1.75rem from both edges, portalled to the body, sliding with the page when the sidebar opens (`--sidebar-reveal-x`) and inert while it is aside. Leave room under the last row (`max-md:pb-safe-24`). One per page; from `md` up it stays a header button.
- **Voice clips:** a round primary play key, a waveform (muted bars at 40%, played part primary) and the time in `caption`; the live waveform is 24px tall and still with reduced motion; the transcript opens on hover, focus or tap and stays in the DOM for screen readers.
- **Copy feedback:** the icon becomes a `fg-success` check for 1.5s (`COPY_FEEDBACK_RESET_MS`), only when the copy succeeded; 150ms fade and scale, skipped on first render and with reduced motion.
- **Status:** server, model and MCP states use status lamps, never coloured text alone.

## Do's and Don'ts

- Do keep fills flat; a visible gradient looks like a 2000s interface.
- Do keep edges faint: blended at rest, noticeable but never strong on focus.
- Do keep the shadow the same on focus. Focus shows in the edge and focus ring, not by lifting.
- Do use status colours only for status. The submit button stays black in light mode and white in dark.
- Do read a semantic token directly where a component takes it as is; a component token only for a value the component decides itself.
- Do add a new colour as a primitive first, then a semantic name, before any component uses it.
- Do give motion a job: show where something went or what changed. A stretch or a settle past the target of at most about 5% and 300ms can feel physical; drop it with reduced motion. Never let a bounce carry something past its container's edge (a tab indicator past its track). If you notice the effect rather than the change, it is too much.
- Do use the surface utility matching the component, not raw `shadow-*`, `border-*`, `backdrop-blur-*`.
- Don't use Tailwind palette classes (`text-amber-500`, `bg-green-500/10`) for meaning in new code. Some older components still do and are being moved over.
- Don't introduce new accent hues (such as a blue submit button) without a design decision.
- Don't put white rims or highlights on large ambient containers such as the sidebar.
- Don't animate for decoration: no motion on unchanged things, no bounces on entrances, nothing that delays the user.
- Don't stack two blurred glass surfaces.
- Don't give a dialog its own phone size; only alerts stay small.
- Don't put more than one floating key on a phone page, or use one for anything but its main action.
- Don't lift a bottom corner action above the home indicator's inset in the installed app, or give it a different gap from the bottom than from the side.
