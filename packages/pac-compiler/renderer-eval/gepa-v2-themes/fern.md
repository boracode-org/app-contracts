---
name: Fern
colors:
  primary: "#214B3B"
  primary-text: "#FFFFFF"
  surface: "#E9F4E9"
  surface-text: "#10271B"
  warn: "#FFEDBF"
  warn-text: "#4E2B08"
  quiet: "#C7DECC"
  quiet-text: "#153A26"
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

Forest green for the main action; use the quiet treatment for secondary actions and gold for warning panels.
