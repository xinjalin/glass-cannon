# Builds the release zip: dist/<name>-v<version>-windows-x64.zip (plus a .sha256 file).
#
#   ./scripts/package.ps1            build in release mode, then package
#   ./scripts/package.ps1 -NoBuild   package what's already in target/release
#
# The zip is everything the meter needs: the program, the game data (the repository's
# gamedata folder, with the GPL-3.0 licence its NOIA2/RATmeter files come under), the docs
# and the licences (the fonts' in fonts/). Npcap isn't included; its licence doesn't allow that, and users install
# it once.

param([switch]$NoBuild)

$ErrorActionPreference = 'Stop'
$Name = 'glass-cannon'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

# Cargo reports its progress on stderr. When the output is captured (a CI log, another
# tool), Windows PowerShell 5.1 turns each of those lines into an error, and 'Stop' would
# end the script at the first one: so cargo runs with 'Continue', and its exit code says
# whether it worked.
function Invoke-Cargo {
  $ErrorActionPreference = 'Continue'
  & cargo @args
  if ($LASTEXITCODE -ne 0) { throw "cargo $($args[0]) failed" }
}

$meta = Invoke-Cargo metadata --format-version 1 --locked | ConvertFrom-Json
$version = ($meta.packages | Where-Object { $_.name -eq 'glass-cannon' }).version

if (-not $NoBuild) {
  Invoke-Cargo build --release --locked --workspace
}

$stem = "$Name-v$version-windows-x64"
$dist = Join-Path $Root 'dist'
$stage = Join-Path $dist $stem
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null

Copy-Item (Join-Path $Root 'target/release/glass-cannon.exe') $stage
Copy-Item README.md, LICENSE, THIRD_PARTY.md $stage

# The launcher's two fonts are inside the program; their licence (the OFL) goes with them.
$fonts = Join-Path $stage 'fonts'
New-Item -ItemType Directory -Force $fonts | Out-Null
foreach ($f in @(@('sora', 'Sora-OFL.txt'), @('jetbrains-mono', 'JetBrainsMono-OFL.txt'))) {
  $licence = Join-Path $Root "crates/glass-cannon/ui/fonts/$($f[0])/OFL.txt"
  if (-not (Test-Path $licence)) { throw "a font's licence is missing: $licence" }
  Copy-Item $licence (Join-Path $fonts $f[1])
}

# Game data: names, icons and skill details, next to the exe where the meter looks.
$data = Join-Path $stage 'gamedata'
Copy-Item -Recurse (Join-Path $Root 'gamedata') $data
foreach ($f in 'skills.json', 'npcs.json', 'skill-details.json', 'theostones.json', 'dungeons.json', 'pets.json', 'npc-names.json', 'arcana.json') {
  if (-not (Test-Path (Join-Path $data $f))) { throw "game data is missing $f" }
}
Copy-Item (Join-Path $Root 'third_party/GPL-3.0.txt') (Join-Path $data 'LICENSE-GPL-3.0.txt')
$skills = Get-Content -Raw (Join-Path $data 'skills.json') | ConvertFrom-Json
$npcs = Get-Content -Raw (Join-Path $data 'npcs.json') | ConvertFrom-Json
$details = Get-Content -Raw (Join-Path $data 'skill-details.json') | ConvertFrom-Json
$stones = Get-Content -Raw (Join-Path $data 'theostones.json') | ConvertFrom-Json
$dungeons = Get-Content -Raw (Join-Path $data 'dungeons.json') | ConvertFrom-Json
$pets = Get-Content -Raw (Join-Path $data 'pets.json') | ConvertFrom-Json
$npcNames = Get-Content -Raw (Join-Path $data 'npc-names.json') | ConvertFrom-Json
@(
  'Game data for Glass Cannon: skill, class and mob names, icons and skill details.'
  ''
  'This folder is not covered by Glass Cannon''s MIT licence. The names, text, numbers and'
  'artwork are from Aion 2 and belong to NCSOFT. See README.md here for details.'
  ''
  'Under GPL-3.0 (LICENSE-GPL-3.0.txt), as published by these projects:'
  "- NOIA2, https://github.com/ZDYoung0519/NOIA2, commit $($skills.source.commit)"
  '  skill names and icons, class icons, boss lists'
  "- RATmeter, https://github.com/Kuroukihime/AIon2-Dps-Meter, commit $($npcs.source.mob_names.commit)"
  '  English mob names and extra skill names'
  'reformatted into skills.json and npcs.json by packet-lab update-data.'
  ''
  'Without a licence:'
  "- skill-details.json, scraped from https://aion2.app/db/skills ($($details.source.scraped)),"
  '  game data compiled by aion2.app; removed on request.'
  "- theostones.json (Theostone grades and effects), from a scraped item database collected"
  "  from public fan databases ($($stones.source.scraped)); removed on request."
  "- dungeons.json (dungeon mobs and modes), from the same kind of scraped monster database"
  "  ($($dungeons.source.scraped)); removed on request."
  "- shop-items.json (the Black Cloud Merchant's pets, skins and Theostones), from the same kind"
  "  of scraped item database ($((Get-Content -Raw (Join-Path $data 'shop-items.json') | ConvertFrom-Json).source.scraped)), with names, grades and newer items from Aion DPS Meter's copy"
  "  of the game's item names (NCSOFT's text, not under that project's MIT licence); removed on request."
  "  Its skin IDs and outfit numbers, and 271 skins' icon names, are from AION 2 Skins & Costumes - MetaBot.GG"
  "  (https://metabot.gg/en/aion-2/skins) and https://aion2data.com/skins, some of them also in"
  "  answers of NCSOFT's character index: not under Glass Cannon's MIT licence; removed on request."
  "- gear.json, wings.json and pantheon.json (gear, wings and Pantheon decorations), from the same"
  "  kind of scraped databases and Aion DPS Meter's copy of the game's tables; removed on request."
  '- places.json (Sealed Dungeon, Stronghold and Dimensional Invasion bosses), written by hand from'
  '  community guides (Legaeon, aion2data.com, ExpCarry) and matched by name to the bosses in npcs.json;'
  '  the hard mode of Abyssal Forge: Ludra, and 29 corrections of the modes in dungeons.json (the hard'
  '  mode of Dying Dramata''s Nest, Stage 2 of the Submerged Life Temple), are from our own recordings.'
  '- maps.json (which dungeon and mode each of 18 dungeon maps is, and one other name of a dungeon),'
  '  written by hand from our own recordings; the map numbers and names are NCSOFT''s.'
  '- boss-scripts.json (when nine dungeon bosses cast what: HP marks, the lengths of their moves and'
  '  what follows what), written by hand from our own recordings; the IDs and names are NCSOFT''s.'
  '- tickets.json (which content ticket is which, and how sure), written by hand from our own'
  '  recordings and the caps in public daily and weekly checklists.'
  "- items.json (names of materials, consumables and currencies), from the same kind of scraped"
  "  item database ($((Get-Content -Raw (Join-Path $data 'items.json') | ConvertFrom-Json).source.scraped)); removed on request."
  "- line-shares.json (which soul-binding lines Korea's ranked players carry, for the inspect"
  "  window's gear grades), from cielui.com's counts ($((Get-Content -Raw (Join-Path $data 'line-shares.json') | ConvertFrom-Json).source.taken)), with each line's"
  "  largest roll from the same kind of scraped item database; skills cielui files under another"
  "  class's ID are put under the class's own; removed on request."
  "- pets.json (pets' names and genus) and npc-names.json (NPCs' names), from the same kind"
  "  of scraped pet and NPC databases ($($pets.source.scraped), $($npcNames.source.scraped)), newer pets from Aion DPS Meter's"
  "  copy of the game's tables; removed on request."
  '- arcana.json (which skills each Arcana can carry, the cards, the sets and their effects), from'
  '  NCSOFT''s published Arcana option table (the Korean game''s), its character index and Aion DPS'
  '  Meter''s copy of the game''s text tables, and Icon_Arcana_Card_*.webp, NCSOFT artwork from its'
  "  game asset server (assets.playnccdn.com), read $((Get-Content -Raw (Join-Path $data 'arcana.json') | ConvertFrom-Json).source.read); removed on request."
  '- Icon_Item_Usable_*.png (scroll, potion and food icons), NCSOFT artwork from its game asset'
  '  server (assets.playnccdn.com), listed in item-icons.json; removed on request.' 
  '- The material, consumable and currency icons items.json names (48 px; some name a pet'
  '  portrait or a buff icon already shipped, at 64 or 96 px), NCSOFT artwork from its game asset'
  "  server (assets.playnccdn.com, the 48 px ones fetched $((Get-Content -Raw (Join-Path $data 'items.json') | ConvertFrom-Json).source.icons.fetched)), by the same scraped"
  '  item database''s icon names; removed on request.'
) | Set-Content -Encoding utf8 (Join-Path $data 'SOURCES.txt')

# Every Rust crate built into the meter, with its licence.
$lines = Invoke-Cargo tree -p glass-cannon -e 'normal,build' --prefix none --locked --format '{p}  {l}  {r}' |
  ForEach-Object { $_ -replace ' \(\*\)$', '' } |
  Where-Object { $_ -and $_ -notmatch '^(glass-cannon|meter-core|arcana-plan) ' } |
  Sort-Object -Unique
@(
  "Rust crates used by $Name v$version (name, version, licence, source)."
  'Generated from Cargo.lock by scripts/package.ps1; some are only used at build time.'
  ''
) + $lines | Set-Content -Encoding utf8 (Join-Path $stage 'THIRD-PARTY-CRATES.txt')

$zip = Join-Path $dist "$stem.zip"
if (Test-Path $zip) { Remove-Item -Force $zip }
# Entries are added one by one with forward slashes: Windows PowerShell 5.1's zip
# helpers write backslash paths, which other unzip tools mishandle.
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$base = (Resolve-Path $stage).Path.TrimEnd('\') + '\'
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create')
try {
  Get-ChildItem -Recurse -File $stage | Sort-Object FullName | ForEach-Object {
    $entry = $_.FullName.Substring($base.Length).Replace('\', '/')
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $entry, 'Optimal')
  }
} finally {
  $archive.Dispose()
}
$hash = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
# One LF-terminated line, so `sha256sum -c` accepts it.
[System.IO.File]::WriteAllText("$zip.sha256", "$hash  $stem.zip`n")

Write-Host "packaged $zip"
Write-Host "sha256 $hash"
