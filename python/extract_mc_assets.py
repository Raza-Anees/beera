"""Step 0 - copy the textures the scenes use out of your installed Minecraft.

The textures belong to Mojang. They are read from your own install and kept in
assets/mc/, which is git-ignored, so they are never committed or shared.

    python python/extract_mc_assets.py            (finds the newest installed version)
    python python/extract_mc_assets.py path/to/version.jar

Prints one JSON line at the end: {"copied": n, "jar": ..., "missing": [...]}.
"""
import json
import os
import pathlib
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
PREFIX = "assets/minecraft/textures/"

BLOCKS = """grass_block_top grass_block_side grass_block_side_overlay dirt coarse_dirt stone cobblestone
mossy_cobblestone oak_log oak_log_top oak_leaves oak_planks oak_sapling glass torch water_still sand gravel
poppy dandelion short_grass fire_0 oak_door_top oak_door_bottom coal_ore iron_ore deepslate stone_bricks
spruce_planks spruce_log bricks cornflower azure_bluet oxeye_daisy bookshelf crafting_table_front
crafting_table_side crafting_table_top furnace_front furnace_side furnace_top glowstone lantern
white_wool red_wool farmland wheat_stage7 andesite
diamond_ore deepslate_diamond_ore lava_still ladder oak_trapdoor cobbled_deepslate""".split() + [f"destroy_stage_{i}" for i in range(10)]

OTHER = [
    "entity/player/wide/steve.png", "entity/player/wide/alex.png",
    "entity/zombie/zombie.png", "entity/creeper/creeper.png",
    "environment/celestial/sun.png", "environment/celestial/moon/full_moon.png",
    "environment/clouds.png", "particle/generic_7.png", "item/iron_pickaxe.png",
    # gameplay (first person): the hotbar, crosshair, hearts and food, and what is in the hand
    "gui/sprites/hud/hotbar.png", "gui/sprites/hud/hotbar_selection.png", "gui/sprites/hud/crosshair.png",
    "gui/sprites/hud/heart/full.png", "gui/sprites/hud/heart/container.png", "gui/sprites/hud/food_full.png",
    "gui/sprites/hud/food_empty.png", "gui/sprites/hud/experience_bar_background.png",
    "item/wooden_pickaxe.png", "item/stone_pickaxe.png", "item/diamond_pickaxe.png", "item/wooden_axe.png",
    "item/diamond.png", "item/stick.png", "item/oak_door.png", "item/coal.png", "item/raw_iron.png",
    # story moments: a sword to fight with, bread to eat, half hearts and half food after a hit or a meal
    "item/iron_sword.png", "item/bread.png", "gui/sprites/hud/heart/half.png", "gui/sprites/hud/food_half.png",
]


def find_jar():
    home = pathlib.Path(os.environ.get("APPDATA", "")) / ".minecraft" / "versions"
    jars = sorted(home.glob("*/*.jar"), key=lambda p: p.stat().st_mtime, reverse=True)
    if not jars:
        sys.exit("No installed Minecraft version found; pass the path to a version .jar")
    return jars[0]


def main():
    jar = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else find_jar()
    out = pathlib.Path(os.environ.get("BEERA_MC_TEXTURES") or ROOT / "assets" / "mc")
    wanted = [f"block/{b}.png" for b in BLOCKS] + OTHER
    done, missing = 0, []
    with zipfile.ZipFile(jar) as z:
        names = set(z.namelist())
        for rel in wanted:
            if PREFIX + rel not in names:
                missing.append(rel)
                continue
            target = out / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(z.read(PREFIX + rel))
            done += 1
    print(f"[assets] {done} textures copied from {jar.name} to assets/mc")
    if missing:
        print("[assets] not in this version:", ", ".join(missing))
    print("@@RESULT " + json.dumps({"copied": done, "jar": str(jar), "missing": missing, "folder": str(out)}))


if __name__ == "__main__":
    main()
