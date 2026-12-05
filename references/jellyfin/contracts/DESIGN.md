---
version: "1.0"
name: "Fieldlight Cinema"
description: "A warm low-light film library with cyan highlights and quiet room-wide contrast."
colors:
  surface: "#101A2D"
  ink: "#EAF3FF"
  accent: "#78D4D0"
  accentInk: "#0D2130"
spacing:
  md: 14px
rounded:
  md: 18px
components:
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: 16px
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accentInk}"
    rounded: "{rounded.md}"
    padding: 12px
---

## Overview

A quiet, dark gallery that leaves the brightest highlights to the footage.

## Colors

Preserve strong contrast between text, controls and the frame surrounding the movie.

## Layout

Keep the catalog visible next to the player on desktop. Move playback into the normal scroll order on narrow screens.

## Components

Use concise transport labels, keyboard-accessible controls, and a readable playback checkpoint.
