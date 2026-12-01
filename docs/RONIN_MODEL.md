# The Ronin — 3D model spec

Today the homepage hero is the realistic brand artwork in a 3D scene, with a real 3D katana that
sheathes as you scroll (`src/components/Site/ronin/artRonin.ts`). This document is the brief for an
optional upgrade: a fully rigged 3D Ronin whose whole body performs the sheath.

**Dropping it in needs no code changes:** put the file at `public/models/ronin.glb` and set
`ART.roninModel` to `'/models/ronin.glb'` in `src/components/Site/content.ts`. If the file fails to
load, the site shows the artwork and logs a warning.

## Look

Match the brand art (`public/brand/samurai.webp`):

- Black lacquered ō-yoroi-style armour: kabuto with a wide flaring shikoro (neck guard) and short
  kuwagata crests, layered sode (shoulder plates), dō (cuirass) with a V-taper, kusazuri (tassets),
  armoured kote and suneate.
- Deep purple (`#32105F`) silk lacing between lames — subtle, not glowing.
- A face cloth covering everything below the eyes; **glowing purple eyes** in the gap.
- The **SocialSamurai "S" emblem** (`public/brand/mark.png`) on the front of the kabuto and on the
  chest.
- A long, ragged scarf at the neck, trailing to the Ronin's left.
- Katana: dark steel blade with a slight curve, black-and-purple tsuka wrap, oval tsuba. Black
  lacquered saya (scabbard) worn through the obi on the left hip, edge up.

Avoid anything cartoonish: realistic proportions (≈1.85 m), physically based materials, believable
cloth.

## Scale, orientation, units

- Metres. Y up. The Ronin **faces +Z**. Feet on y = 0, centred on the origin.
- glTF 2.0 binary (`.glb`).

## Rig

- One skinned armature. Any standard humanoid naming is fine (Mixamo, Rigify export, UE mannequin).
- Bones for each scarf segment, named `Scarf…` (e.g. `Scarf.001` … `Scarf.008`). The site adds a
  little procedural wind on top of whatever the clips do to them.
- The katana and saya can be skinned to hand/hip bones or be separate nodes parented to them;
  either way **name the katana's root node `Katana`** (the site attaches the blade's purple light to it).

## Animation clips (names are exact, case-insensitive)

The site never lets clips play on their own. It **scrubs** them from scroll position, so they must
work when sampled at any time, forward or backward.

| Clip | Required | Length | What it is |
|---|---|---|---|
| `Sheath` | **yes** | 4–6 s | The whole sequence, from the drawn guard to at rest. Frame 0 must match `Hold`; the last frame must match `Rest`. |
| `Hold` | recommended | 3–4 s, loops | Breathing idle in the stage-1 pose: katana drawn, held diagonally in the right hand, left hand at the scabbard mouth. Subtle. |
| `Rest` | recommended | 3–4 s, loops | Breathing idle at rest: katana sheathed, left hand on the scabbard by the guard, right arm relaxed. |
| `Draw` | optional | 2–3 s | Reverse of the end of `Sheath` (reserved for the closing scene). |
| `Idle` | optional | loops | Used if `Rest` is missing. |

### What happens inside `Sheath` (timing as a fraction of the clip)

| Fraction | Stage | Motion |
|---|---|---|
| 0.00 | 1 — The warrior | Low stance. Katana unsheathed, held diagonally across the body, tip up and to his left. Left hand at the koiguchi (scabbard mouth). |
| 0.00–0.18 | 2 — Movement | Right shoulder turns in, the blade swings down and across the front of the body. The left hand pulls the saya forward so the mouth sits in front of the belly. Head turns to look at the mouth. |
| 0.18–0.33 | 3 — Alignment | The blade rotates edge-up and lines up with the scabbard. The tip meets the mouth, the back of the blade guided over the left hand. |
| 0.33–0.78 | 3 — Sheathing | The blade slides in along the scabbard's own curve: slow and steady, then a short firm push to seat the tsuba against the mouth. The right hand keeps a proper grip on the tsuka the whole time. |
| 0.78–1.00 | 4 — At rest (zanshin) | The saya returns to the hip, the right hand releases to the side, the stance rises. He stands calmly, left hand near the sword, eyes forward. |

No teleporting: the blade must be visibly inside the saya as it disappears (model the saya hollow
enough, or make the blade geometry pass inside it).

## Materials (names are exact)

| Material name | Used for | The site does |
|---|---|---|
| `RoninEyes` | Eye glow | Drives `emissiveIntensity` (gentle pulse). Give it a purple emissive colour (`#C9A8FF`). |
| `RoninEnergy` | A thin glowing shell or edge on the blade | Drives `emissiveIntensity` from 3 (drawn) down to almost 0 (sheathed). Purple emissive (`#7628FF`). |

Everything else: PBR metallic-roughness. Lacquer ≈ black base, metalness 0.4–0.6, roughness
0.3–0.4 (clearcoat if you use `KHR_materials_clearcoat`). Steel: metalness 0.9+, roughness 0.15–0.3.

## Budgets (this runs on phones)

- ≤ 60k triangles total (≤ 35k ideal), ≤ 80 bones, ≤ 4 influences per vertex.
- Textures ≤ 2048², WebP inside the GLB (`EXT_texture_webp`); one atlas for armour if possible.
- Final file **≤ 6 MB**, ideally ≤ 3 MB.

Optimise with [glTF-Transform](https://gltf-transform.dev):

```bash
npx @gltf-transform/cli optimize ronin-source.glb public/models/ronin.glb --compress meshopt --texture-compress webp --texture-size 2048
```

The site's loader supports **Meshopt** compression (decoder bundled). Don't use Draco or KTX2:
they need extra decoder files the site doesn't ship.

## Testing it

1. Put the file in `public/models/ronin.glb` and set `ART.roninModel` as above.
2. `npm run dev`, open the homepage and scroll slowly down and back up. The pose must follow the
   scroll exactly in both directions.
3. Check `?ronin=lite` (phone settings) and `?ronin=static` (2D fallback).
