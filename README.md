# Abandoned Hospital 3D (Map → 3D)

Interactive 4K 3D reconstruction of an abandoned hospital corridor built with **Three.js + Vite** and **Google Nano Banana 3** perception & layer maps, inspired by and built upon [xikhar/playbanana3](https://github.com/xikhar/playbanana3) (MIT License).

**Live Demo:** https://tackcrypto1031.github.io/abandoned-hospital-3d/

## Features

- **True 4K UV Texture Sampling**: Combines a dense depth-reconstructed 3D mesh with full `3840×2160` UV texture sampling for sharp corridor detail.
- **Nano Banana 3 Dense Perception**: Decodes 7-edge Hilbert rainbow metric depth (`depth.png`), OpenGL surface normals (`normals.png`), instance segmentation (`segments.png`), and inpainted background layer (`background.jpg` + `bgdepth.png`) to fill disocclusion holes behind foreground objects.
- **Immersive First-Person Exploration**: Default dark atmospheric lighting with a real-time depth-raymarched handheld **Flashlight (`F`)**, plus throwable **Glow Balls (`G`)**, **Basketballs (`B`)**, and **Paintballs (`P`)** that collide with the reconstructed 3D surfaces.
- **Collapsible Engineering Drawer (`調整參數`)**: Inspect Color / Depth / Normals / Segments views, switch between Surface Mesh and Point Cloud, add up to 8 draggable 3D point lights, drop in your own maps, or export the reconstructed mesh as `.glb`.

## Controls

| Input | Action |
|---|---|
| Left-drag | Orbit camera |
| Right-drag / Two fingers | Pan camera |
| Scroll | Zoom |
| `W` `A` `S` `D` `Q` `E` | Fly through corridor |
| `F` | Toggle handheld flashlight |
| `G` | Throw glowing ball |
| `B` | Throw basketball |
| `P` | Throw paintball |
| `R` | Reset camera view |
| `Esc` | Stop click-to-throw / close drawer |

## Local Development

```bash
npm install
npm run dev
```

To build the static bundle to `dist/`:

```bash
npm run build
```

## Credits

- Core depth decoding, normal refinement, background stitching, and physics engine adapted from [xikhar/playbanana3](https://github.com/xikhar/playbanana3) (MIT License).
- 4K scene, empty background, metric depth, normals, and segmentation maps generated with Google `gemini-nano-banana-3`.
