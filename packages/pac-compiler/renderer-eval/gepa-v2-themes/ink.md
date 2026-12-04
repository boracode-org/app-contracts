---
name: Ink
colors:
  primary: "#C4D4FF"
  primary-text: "#152044"
  surface: "#161C2D"
  surface-text: "#EFF2FA"
  warn: "#391A30"
  warn-text: "#F9D9EC"
  quiet: "#273752"
  quiet-text: "#E2E9F9"
typography:
  body:
    fontFamily: system-ui
    fontSize: 1rem
spacing:
  md: 12px
rounded:
  md: 8px
components:
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.surface-text}"
  panel-warning:
    backgroundColor: "{colors.warn}"
    textColor: "{colors.warn-text}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-text}"
  button-quiet:
    backgroundColor: "{colors.quiet}"
    textColor: "{colors.quiet-text}"
---

## Overview

Soft lavender for the main action; muted slate for secondary actions and plum for warning panels.
