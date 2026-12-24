# Inkling

Draw and paint on the map in Foundry VTT (v14), in any game system. Everyone sees it live, and it stays on the scene until
someone rubs it out.

![The brush panel, and a stroke with each of the six brushes](inkling.jpg)

## Drawing

Click the **pen-nib button** in the toolbar on the left, then press and drag on the map.

- **Pen:** a clean, even line.
- **Paintbrush:** six brushes: Soft Round, Ink, Dry Brush, Chalk, Watercolor and Marker.
- **Eraser:** rubs out only the part you drag over, paint included.
- **Palette:** pick the brush, the color, the thickness and how see-through it is. The thickness counts for the eraser too.

Click any other button in the left column to stop drawing.

## Without leaving what you're doing

| Key | What It Does |
|---|---|
| **Hold V** | Pen |
| **Hold H** | Paintbrush |
| **Hold G** | Rub out |
| **Shift+G** | Clear All, asks first |

Change the keys in **Configure Controls**.

## With an Apple Pencil

Press lightly for a thin line, lean in for a wide one. Once Inkling has seen the Pencil, only the Pencil draws, so your palm can
rest on the map. Reload the page to draw with a finger again.

## Good to know

- Players need Foundry's **Use Drawing Tools** permission (**User Permissions**). Without it they only watch.
- Players rub out and clear their own lines. The GM can rub out and clear everyone's.
- Drawings made with Foundry's own tools are never touched.
- With Inkling switched off, its lines still show, as plain Foundry drawings.

## Install

In Foundry: **Add-on Modules → Install Module**, and paste this into **Manifest URL**:

```
https://github.com/MrJamela/inkling/releases/latest/download/module.json
```

Then turn it on in your world's **Manage Modules**.
