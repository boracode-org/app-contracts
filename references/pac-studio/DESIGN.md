---
version: "1.0"
name: "PAC Studio"
description: "A focused contract editor with a quiet color palette and readable verification receipts."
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

A quiet, dark workbench with clear authoring and verification surfaces.

## Colors

Preserve strong contrast between source, actions, diagnostics and evidence.

## Layout

Place the contract editor alongside the result on desktop. Keep the authoring order in one column on narrow screens.

## Components

Use clear operation labels, keyboard-accessible controls, and a concise verification receipt.
