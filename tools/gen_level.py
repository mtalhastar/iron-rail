"""Generates public/level/iron-rail.json (the layout the game loads).
Spacious indoor tactical buildings with wide multi-side entry/exit doors, indoor guards & backstab targets,
3 watchtower overwatch snipers, 5 physical IGI 2 wall alarm panels, 3 watchtower ziplines, and 6 distinct firearms.
Axes: +x east, +z south, -z north. yaw 0 faces -z; pi/2 faces -x; -pi/2 faces +x; pi faces +z."""
import json, math, random

PI = math.pi
L = dict(
    name="Operation Iron Rail",
    bounds=dict(minX=-125, maxX=125, minZ=-90, maxZ=90),
    spawn=dict(x=-148, z=-14, y=6.5, yaw=-PI / 2),
    buildings=[],
    props=[],
    fences=[],
    towers=[],
    rails=[],
    ground=[],
    guards=[],
    cameras=[],
    crates=[],
    reinforcements=[],
    shadowZones=[],
    dummies=[],
    alarmPanels=[],
    ziplines=[],
)
P = L['props']


def prop(t, x, z, **k):
    P.append(dict(t=t, x=round(x, 2), z=round(z, 2), **k))


def door(side, at, w=2.4):
    return dict(side=side, at=at, w=w)


# ---------- perimeter fence: x -100..100, z -70..70; gaps: west gate, east gate, rail entrance
def fence(x1, z1, x2, z2, h=3):
    L['fences'].append(dict(x1=x1, z1=z1, x2=x2, z2=z2, h=h))


fence(-100, -70, -100, -5)
fence(-100, 5, -100, 36.6)
fence(-100, 39.4, -100, 70)
fence(100, -70, 100, -4)
fence(100, 4, 100, 70)
fence(-100, -70, -74, -70)
fence(-74, -70, -46, -70, 2.0)  # low climb section behind Warehouse 1
fence(-46, -70, 100, -70)
fence(-100, 70, 100, 70)

# climb steps outside the low north fence
prop('block', -60, -72.7, w=1.6, h=0.9, d=1.6)
prop('block', -60, -71.0, w=1.6, h=1.7, d=1.2)
prop('crates', -66, -74, n=3)
prop('barrel', -55, -73.5)
prop('barrel', -54.4, -74.2)

# ---------- ground pads (expanded to match larger indoor buildings)
G = L['ground']
G.append(dict(tex='asphalt', x=-62, z=0, w=124, d=8, y=0.012))
G.append(dict(tex='asphalt', x=50, z=0, w=100, d=8, y=0.012))
G.append(dict(tex='asphalt', x=-112, z=0, w=26, d=7, y=0.012, color=0xb0a898))
G.append(dict(tex='asphalt', x=0, z=-20, w=7, d=40, y=0.012))
G.append(dict(tex='asphalt', x=60, z=-26, w=6, d=52, y=0.012))
for (x, z, w, d) in [
    (-60, -46, 36, 26),  # Warehouse 1 pad
    (-72, -13, 24, 19),  # Expanded Security Office pad
    (35, -49, 28, 20),   # Expanded Dispatch pad
    (55, -13, 30, 20),   # Expanded Barracks pad
    (-20, 28, 22, 18),   # Expanded Armory pad
    (62, 32, 32, 24),    # Warehouse 2 pad
    (86, 0, 26, 18),     # East Bay truck pad
    (-96, -8, 8, 6),     # Gatehouse pad
]:
    G.append(dict(tex='concrete', x=x, z=z, w=w, d=d, y=0.02))
G.append(dict(tex='dirt', x=-20, z=52, w=40, d=22, y=0.015))

# ---------- spacious indoor buildings with multiple wide entry & exit doors
B = L['buildings']

# 1. Warehouse 1 (28x18m, wide 3.8m cargo bays + west personnel stealth door)
B.append(dict(
    id='warehouse1', x=-60, z=-46, w=28, d=18, h=7.2, tex='metal', color=0x9aa0a0,
    doors=[door('s', -6, 3.8), door('n', 6, 3.8), door('e', 0, 3.8), door('w', 4, 2.2)],
    windows=[door('s', 6, 2.6), door('n', -6, 2.6)],
    floor='concrete', roofColor=0x585d62, lamp=24, skylight=True,
    sign=dict(text='WAREHOUSE 1', side='s', at=-6),
))

# 2. Security Office (expanded from 12x9 -> 16x12m, h=3.8m; 3 exterior entry/exit doors + wide 2.2m inner doorway!)
B.append(dict(
    id='security', x=-72, z=-13, w=16, d=12, h=3.8, tex='brick', color=0xc8b0a0,
    doors=[door('s', -4.2, 2.3), door('e', 1.5, 2.3), door('n', 4.2, 2.2)],
    windows=[door('w', 0, 2.4), door('s', 3.6, 2.4), door('n', -3.6, 2.4)],
    walls=[dict(x1=1.2, z1=-6, x2=1.2, z2=6, doors=[dict(at=1.5, w=2.2)])],
    floor='wood', floorColor=0x9a8a78, lamp=18,
    sign=dict(text='SECURITY OFFICE', side='s', at=-4.2),
))

# 3. Dispatch Center (expanded from 16x10 -> 20x13m, h=4.0m; south, west, AND east exit doors + spacious 2.2m inner doors!)
B.append(dict(
    id='dispatch', x=35, z=-49, w=20, d=13, h=4.0, tex='plaster', color=0xd8cfb8,
    doors=[door('s', -5.2, 2.4), door('w', 2.6, 2.3), door('e', -2.4, 2.3)],
    windows=[door('s', 4.5, 2.6), door('n', -4.2, 2.6), door('n', 4.5, 2.6)],
    walls=[
        dict(x1=-10, z1=0, x2=2.5, z2=0, doors=[dict(at=-4.5, w=2.2)]),
        dict(x1=2.5, z1=-6.5, x2=2.5, z2=6.5, doors=[dict(at=2.6, w=2.2)]),
    ],
    floor='wood', floorColor=0x8a7a68, lamp=20,
    sign=dict(text='DISPATCH', side='s', at=-5.2),
))

# 4. Barracks (expanded from 18x9 -> 22x12m, h=3.8m; north, south, west, AND east doors for clean room-to-room CQB!)
B.append(dict(
    id='barracks', x=55, z=-13, w=22, d=12, h=3.8, tex='plaster', color=0x9aa080,
    doors=[door('n', -6, 2.4), door('s', 6, 2.4), door('w', 0, 2.3), door('e', 0, 2.3)],
    windows=[door('s', -4.5, 2.4), door('n', 4.5, 2.4)],
    walls=[dict(x1=4.5, z1=-6, x2=4.5, z2=6, doors=[dict(at=0, w=2.2)])],
    floor='wood', floorColor=0x7a6a58, lamp=18,
    sign=dict(text='BARRACKS', side='n', at=-6),
))

# 5. Armory / Supply (expanded from 9x7 -> 14x11m, h=3.8m; north entrance, south rear exit, AND west flank door!)
B.append(dict(
    id='armory', x=-20, z=28, w=14, d=11, h=3.8, tex='concrete', color=0xa8a49a,
    doors=[door('n', -2.5, 2.3), door('s', 2.5, 2.3), door('w', 0, 2.2)],
    windows=[door('e', 0, 2.2), door('n', 3.2, 2.0)],
    floor='concrete', lamp=14,
    sign=dict(text='ARMORY', side='n', at=-2.5),
))

# 6. Warehouse 2 (expanded to 24x16m, h=6.8m; west + north cargo bays + south stealth door)
B.append(dict(
    id='warehouse2', x=62, z=32, w=24, d=16, h=6.8, tex='metal', color=0x8a9098,
    doors=[door('w', 0, 3.8), door('n', 5.5, 3.4), door('s', -5.5, 2.2)],
    windows=[door('e', 0, 2.6)],
    roofColor=0x585d62, lamp=20, skylight=True,
    sign=dict(text='WAREHOUSE 2', side='n', at=5.5),
))

# 7. East Supply Truck Bay & West Gatehouse
B.append(dict(id='bay', x=86, z=0, w=18, d=10, h=5, tex='metal', color=0x888888, doors=[], open=True, lamp=0, shadow=False, roofColor=0x4a4f55))
B.append(dict(id='gatehouse', x=-96, z=-9, w=3.6, d=3.6, h=2.9, tex='plaster', color=0xa8a090, doors=[door('s', 0, 1.3)], windows=[door('e', 0, 1.6), door('w', 0, 1.6)], shadow=False))

L['shadowZones'] += [dict(x=-8, z=21, w=14, d=5), dict(x=-92, z=38, w=10, d=3), dict(x=20, z=-10, w=20, d=6)]

# ---------- spacious interiors (clear central walkways so player & indoor guards move freely!)
# Warehouse 1 interior (x: -74..-46, z: -55..-37)
for x in (-70, -64, -56, -50):
    prop('shelf', x, -52.5, w=2.4, rot=0)
    if x != -64:
        prop('shelf', x, -39.5, w=2.4, rot=0)
prop('pallet', -69, -46, n=3)
prop('pallet', -51, -46, n=2)
prop('crates', -72.5, -46, n=4)
prop('barrel', -47.5, -53)
prop('barrel', -47.5, -52.1)

# Security Office interior (x: -80..-64, z: -19..-7; inner wall at x = -70.8, door at z = -11.5)
prop('terminal', -75.5, -17.6, id='camera_terminal', color=0x40a0ff, rot=0)
prop('desk', -75.5, -18.0, w=2.6, d=0.9)
prop('cabinet', -79.1, -17.5)
prop('cabinet', -79.1, -16.7)
prop('bench', -78.2, -8.2, w=2.2)
prop('desk', -67.2, -8.5, w=2.2, d=0.9)
prop('monitor', -67.2, -8.6, color=0x40ff90)
prop('cabinet', -64.9, -17.6)

# Dispatch interior (x: 25..45, z: -55.5..-42.5; inner walls at z=-49 and x=37.5)
prop('desk', 41.8, -53.8, w=2.6, d=1.0)
prop('terminal', 41.8, -54.1, id='ignition_codes', color=0xffc040)
prop('cabinet', 44.0, -54.6)
prop('cabinet', 44.0, -53.8)
prop('table', 30.5, -45.5, w=3.0, d=1.2)
prop('desk', 28.5, -54.0, w=2.0, d=0.85)
prop('monitor', 28.5, -54.1)
prop('cabinet', 26.0, -43.8)

# Barracks interior (x: 44..66, z: -19..-7; inner wall at x = 59.5, door at z = -13)
for x in (46.5, 50.5, 54.5):
    prop('bunk', x, -17.6, rot=0)
    prop('bunk', x, -8.4, rot=0)
prop('locker', 62.2, -17.9, n=5)
prop('table', 62.8, -9.2, w=2.2, d=1.0)
prop('bench', 62.8, -8.0, w=2.0)

# Armory interior (x: -27..-13, z: 22.5..33.5)
prop('shelf', -24.5, 32.3, w=2.4)
prop('shelf', -15.5, 32.3, w=2.4)
prop('crates', -14.5, 24.2, n=3)
prop('barrel', -25.6, 24.0)

# Warehouse 2 interior (x: 50..74, z: 24..40)
for z in (26.5, 36.5):
    prop('pallet', 53, z, n=2)
prop('crates', 58, 26.5, n=4)
prop('shelf', 66, 38.8, w=2.4)
prop('shelf', 70.5, 38.8, w=2.4)
prop('container', 64, 34.5, rot=0)
prop('barrel', 72.5, 26.5)
prop('barrel', 72.5, 27.4)

# East Supply Truck Bay & West Gate props
prop('truck', 86, 0, rot=PI, id='supply_truck')
prop('barrier', 96, 6)
prop('barrier', 96, -6)
prop('crates', 78, -4, n=2)
prop('barrel', 92, -6.5)
prop('lightpole', 78, 5.5, h=5)
prop('barrier', -95, -3.4, rot=PI / 2)
prop('barrier', -95, 3.4, rot=PI / 2)
prop('sandbags', -92, 0, rot=PI / 2)
prop('lightpole', -98, 7, h=8)
prop('lightpole', -98, -7, h=8)

# ---------- rail line (z=38)
L['rails'] += [dict(x1=-125, x2=100, z=38), dict(x1=-125, x2=-28, z=44)]
prop('wagon', -97, 38, v='flat', color=0x6a4a30)
prop('wagon', -81, 38, v='box', color=0x6a3a2a)
prop('wagon', -64, 38, v='tank', color=0x585860)
prop('wagon', -47, 38, v='box', color=0x3a4a5a)
prop('wagon', 30, 38, v='box', color=0x7a5a2a)
prop('wagon', 46, 38, v='flat', color=0x5a5a4a)
prop('wagon', -70, 44, v='box', color=0x4a3a3a)
prop('wagon', -54, 44, v='tank', color=0x6a6a64)
prop('crane', 10, 38, w=12)
prop('lightpole', -30, 41, h=9)
prop('lightpole', 10, 41, h=9)
prop('lightpole', 55, 41, h=9)

# ---------- container yard & fuel farm
rows = [
    (-22, -26, 0), (-8, -26, 0), (8, -26, 0), (24, -26, 0),
    (-15, -18, 0), (0, -14, PI / 2), (18, -17, 0),
    (-24, 4, 0), (-10, 8, 0), (6, 10, 0), (22, 8, 0),
    (-16, 14, PI / 2), (30, 14, 0), (14, 20, 0),
]
for (x, z, r) in rows:
    prop('container', x, z, rot=r, n=1 + (int(abs(x * 3 + z)) % 3 == 0))
prop('container', 72, -28, rot=PI / 2, n=2)
prop('container', 72, -18, rot=PI / 2, n=1)
prop('container', 80, -26, rot=PI / 2, n=1)
prop('container', 40, 6, rot=0, n=2)
prop('tank', -45, 54, w=4.5, h=8)
prop('tank', -35, 56, w=4.5, h=8)
prop('tank', -26, 55, w=3.2, h=6, color=0xd8c8a8)
prop('barrier', -40, 49, rot=PI / 2)
prop('barrier', -30, 49)
prop('barrel', -30, 52)
prop('barrel', -29.2, 52.4)
prop('barrel', -29.6, 51.4)
for (x, z) in [(-40, -8), (-32, 12), (14, -34), (50, 2), (28, 24), (-10, -40), (82, -20), (85, 22)]:
    prop('barrel', x, z)
    prop('barrel', x + 0.7, z + 0.4)
for (x, z) in [(-88, -30), (-88, 22), (20, -64), (80, -58), (76, 58), (-10, 62)]:
    prop('crates', x, z, n=3 + int(abs(x) % 3))
for (x, z) in [(-82, 0), (-50, 8), (-5, 6), (25, 3), (45, -4), (70, 8)]:
    prop('lightpole', x, z + (6.5 if z >= 0 else -6.5), h=9)
for (x, z) in [(-15, 36), (-35, -30), (10, -60), (52, -30), (-85, 14)]:
    prop('lightpole', x, z, h=8)
for (x, z, r) in [(-8, 50, 0), (8, -2, PI / 2), (-45, -20, PI / 2), (35, -20, 0), (75, 10, PI / 2)]:
    prop('barrier', x, z, rot=r)

# ---------- 4 watchtowers
L['towers'] += [
    dict(x=0, z=-66, h=9, searchlight=True),
    dict(x=92, z=-34, h=7, searchlight=True),
    dict(x=-98, z=13, h=6),
    dict(x=-98, z=-13, h=6),
]

# ---------- trees, bushes & rocks outside perimeter
random.seed(4)
for _ in range(70):
    side = random.choice(['w', 'n', 'e'])
    x = random.uniform(-150, -104) if side == 'w' else random.uniform(-110, 120) if side == 'n' else random.uniform(106, 150)
    z = random.uniform(-110, 100) if side != 'n' else random.uniform(-110, -76)
    if abs(z) < 8 and x < -100:
        continue
    if math.hypot(x + 148, z + 14) < 14:
        continue
    prop(random.choice(['tree', 'tree', 'bush', 'rock']), x, z, rot=random.random() * 6.28, w=random.uniform(0.8, 1.8))
for (x, z) in [(-112, -10), (-112, 10)]:
    prop('barrel', x, z)
prop('block', -108, 7, w=1.5, h=0.9, d=1.0)

# ---------- 20 tactical hostiles: 3 Watchtower Overwatch Snipers + Indoor Room Guards + Exterior Patrols!
Gd = L['guards']
# West Gate sentries (2)
Gd.append(dict(x=-93.5, z=-3.5, yaw=PI / 2))
Gd.append(dict(x=-93.5, z=3.5, yaw=PI / 2))
# 3 Watchtower Overwatch Snipers (North 9m tower, East 7m tower, South-West 6m tower!)
Gd.append(dict(x=0, z=-66, y=9.1, role='sniper', yaw=PI))
Gd.append(dict(x=92, z=-34, y=7.1, role='sniper', yaw=PI / 2 + 0.38))
Gd.append(dict(x=-98, z=13, y=6.1, role='sniper', yaw=-PI / 2 + 0.25))
# INDOOR GUARDS (stationed & patrolling inside rooms—ideal for covert indoor CQB & silent Combat Knife backstabs!)
# 1. Security Office camera operator (facing North monitors -> sneak in South/East door for silent knife kill!)
Gd.append(dict(x=-75.5, z=-15.2, yaw=0))
# 2. Warehouse 1 indoor aisle patrol
Gd.append(dict(x=-67, z=-46, route=[[-67, -46], [-53, -46], [-53, -43], [-67, -43]]))
# 3. Armory indoor quartermaster (facing South weapon shelves -> sneak in North door for silent backstab!)
Gd.append(dict(x=-20, z=29.8, yaw=PI))
# 4. Dispatch indoor officer + indoor operations guard
Gd.append(dict(x=40.5, z=-50.5, role='officer', route=[[40.5, -50.5], [40.5, -46.0], [33.0, -46.0]]))
Gd.append(dict(x=29.5, z=-51.5, yaw=PI))
# 5. Barracks indoor guards (2 inside + 1 patrolling out the door)
Gd.append(dict(x=51.5, z=-13, route=[[48, -13], [56, -13]]))
Gd.append(dict(x=62.5, z=-13.5, yaw=-PI / 2))
# 6. Warehouse 2 indoor cargo guard
Gd.append(dict(x=58, z=32, route=[[55, 31], [69, 31], [69, 27]]))
# Yard patrols (7)
Gd.append(dict(x=-85, z=-26, route=[[-85, -26], [-42, -26], [-42, -63], [-85, -63]]))
Gd.append(dict(x=-84, z=4, route=[[-84, 4], [-20, 4], [42, 4], [-20, -4]]))
Gd.append(dict(x=-50, z=31, route=[[-50, 31], [38, 31], [38, 46], [-50, 46]]))
Gd.append(dict(x=-20, z=-22, route=[[-20, -22], [28, -22], [28, 18], [-20, 18]]))
Gd.append(dict(x=74, z=-30, route=[[74, -34], [82, 18], [60, 20]]))
Gd.append(dict(x=-80, z=60, route=[[-80, 62], [88, 62]]))
Gd.append(dict(x=49, z=-21, route=[[49, -22], [62, -22], [62, -5], [49, -5]]))

L['reinforcements'] = [dict(x=49, z=-20), dict(x=68, z=-13), dict(x=96, z=8)]

# ---------- 5 Physical IGI 2 Wall-Mounted Alarm Panels + Speaker Sirens
L['alarmPanels'] = [
    dict(x=-64.0, z=-6.8, yaw=0, label='SECURITY WALL'),
    dict(x=-46.0, z=-36.8, yaw=0, label='WAREHOUSE 1'),
    dict(x=-13.0, z=22.3, yaw=PI, label='ARMORY POST'),
    dict(x=44.0, z=-19.2, yaw=PI, label='BARRACKS GATE'),
    dict(x=25.0, z=-42.3, yaw=0, label='DISPATCH WALL'),
]

# ---------- 3 Classic IGI Watchtower-to-Compound Steel Ziplines
L['ziplines'] = [
    dict(x1=-96.4, y1=7.3, z1=-13.0, x2=-62.0, y2=2.2, z2=-29.0, label='WEST TOWER -> WAREHOUSE'),
    dict(x1=0.0, y1=10.3, z1=-64.2, x2=2.0, y2=4.9, z2=-26.5, label='NORTH TOWER -> CONTAINERS'),
    dict(x1=90.2, y1=8.3, z1=-34.0, x2=73.0, y2=2.3, z2=-10.0, label='EAST TOWER -> TRUCK BAY'),
]

# ---------- security cameras (3)
L['cameras'] = [
    dict(x=-88, y=5.5, z=12, yaw=-PI / 2, sweep=0.9),
    dict(x=-30, y=6.0, z=62, yaw=0, sweep=0.9),
    dict(x=96, y=5.5, z=10, yaw=PI / 2, sweep=0.8),
]

# ---------- loot crates (all 6 distinct firearms + grenades & ammo strategically placed!)
C = L['crates']
# West infiltration approach: Glock 17 SD extra ammo + Overwatch Ridge SVD Dragunov Sniper Crate!
C.append(dict(x=-111, z=7.5, rot=0, weapon='pistol', rounds=24, label='G17 SD AMMO'))
C.append(dict(x=-118, z=-24, rot=0.35, weapon='sniper', rounds=20, label='SVD DRAGUNOV'))
# Security Office indoor safe crate: Desert Eagle .50 AE!
C.append(dict(x=-66.5, z=-17.2, rot=PI, weapon='deagle', rounds=21, label='DEAGLE .50 AE'))
# Armory indoor weapon crates: MP5SD6 Suppressed SMG + AKM Assault Rifle!
C.append(dict(x=-24.5, z=28.0, rot=PI / 2, weapon='smg', rounds=90, grenades=2, label='MP5SD6 + NADES'))
C.append(dict(x=-15.5, z=28.0, rot=-PI / 2, weapon='rifle', rounds=90, label='AKM 7.62 RIFLE'))
# Barracks indoor crate: SPAS-12 Combat Shotgun!
C.append(dict(x=63.2, z=-15.2, rot=PI, weapon='shotgun', rounds=24, grenades=1, label='SPAS-12 SHOTGUN'))
# Resupply crates in Warehouse 1, Dispatch & East Bay
C.append(dict(x=-72.0, z=-50.5, rot=PI / 2, rounds=30, grenades=2, label='AMMO + NADES'))
C.append(dict(x=31.0, z=-53.0, rot=0, rounds=30, grenades=1, label='AMMO + NADE'))
C.append(dict(x=75.0, z=28.0, rot=0, rounds=40, grenades=2, label='EAST BAY SUPPLY'))

L['dummies'] = [[-113, -4], [-116, 12], [-118, -12]]
json.dump(L, open('public/level/iron-rail.json', 'w'), indent=1)
print(len(P), 'props', len(L['guards']), 'guards', len(L['crates']), 'crates')
