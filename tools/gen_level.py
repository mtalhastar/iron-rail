"""Generates public/level/iron-rail.json (the layout the game loads). Edit this or the JSON directly, or use the in-game editor (?edit=1).
Axes: +x east, +z south, -z north. yaw 0 faces -z; pi/2 faces -x; -pi/2 faces +x; pi faces +z."""
import json, math
PI = math.pi
L = dict(name="Operation Iron Rail", bounds=dict(minX=-125, maxX=125, minZ=-90, maxZ=90), spawn=dict(x=-148, z=-14, y=6.5, yaw=-PI/2),
         buildings=[], props=[], fences=[], towers=[], rails=[], ground=[], guards=[], cameras=[], crates=[], reinforcements=[], shadowZones=[], dummies=[])
P = L['props']
def prop(t, x, z, **k): P.append(dict(t=t, x=round(x, 2), z=round(z, 2), **k))
def door(side, at, w=2.4): return dict(side=side, at=at, w=w)

# ---------- perimeter fence: x -100..100, z -70..70; gaps: west gate, east gate, rail entrance
def fence(x1, z1, x2, z2, h=3): L['fences'].append(dict(x1=x1, z1=z1, x2=x2, z2=z2, h=h))
fence(-100, -70, -100, -5); fence(-100, 5, -100, 36.6); fence(-100, 39.4, -100, 70)       # west (gate z -5..5, rail gap z 36.6..39.4)
fence(100, -70, 100, -4); fence(100, 4, 100, 70)                                         # east (gate z -4..4)
fence(-100, -70, -72, -70); fence(-72, -70, -48, -70, 2.0); fence(-48, -70, 100, -70)      # north; low section behind Warehouse 1 = climb spot
fence(-100, 70, 100, 70)                                                                 # south (sea side)
# climb steps outside the low fence
prop('block', -60, -72.7, w=1.6, h=0.9, d=1.6); prop('block', -60, -71.0, w=1.6, h=1.7, d=1.2)
prop('crates', -66, -74, n=3); prop('barrel', -55, -73.5); prop('barrel', -54.4, -74.2)

# ---------- ground
G = L['ground']
G.append(dict(tex='asphalt', x=-62, z=0, w=124, d=8, y=0.012)); G.append(dict(tex='asphalt', x=50, z=0, w=100, d=8, y=0.012))
G.append(dict(tex='asphalt', x=-112, z=0, w=26, d=7, y=0.012, color=0xb0a898))                      # access road to the gate
G.append(dict(tex='asphalt', x=0, z=-20, w=7, d=40, y=0.012)); G.append(dict(tex='asphalt', x=60, z=-26, w=6, d=52, y=0.012))
for (x, z, w, d) in [(-60, -45, 34, 24), (-72, -12, 20, 16), (35, -48, 26, 18), (55, -12, 28, 17), (-20, 28, 18, 14), (62, 32, 30, 22), (86, 0, 26, 18), (-96, -8, 8, 6)]:
    G.append(dict(tex='concrete', x=x, z=z, w=w, d=d, y=0.02))
G.append(dict(tex='dirt', x=-20, z=52, w=40, d=22, y=0.015))   # fuel farm pad

# ---------- buildings
B = L['buildings']
B.append(dict(id='warehouse1', x=-60, z=-45, w=26, d=16, h=7, tex='metal', color=0x9aa0a0, doors=[door('s', -6, 3.6), door('n', 6, 3.6), door('e', 0, 3.6)], windows=[], floor='concrete', roofColor=0x585d62, lamp=22, skylight=True, sign=dict(text='WAREHOUSE 1', side='s', at=-6)))
B.append(dict(id='security', x=-72, z=-12, w=12, d=9, h=3.4, tex='brick', color=0xc8b0a0, doors=[door('s', -3, 1.6), door('e', 0, 1.6)], windows=[door('w', 1, 2.0), door('s', 3, 2.0), door('n', -2, 2.0)],
              walls=[dict(x1=1.5, z1=-4.5, x2=1.5, z2=4.5, doors=[dict(at=1, w=1.4)])], floor='wood', floorColor=0x9a8a78, lamp=14, sign=dict(text='SECURITY OFFICE', side='s', at=-3)))
B.append(dict(id='dispatch', x=35, z=-48, w=16, d=10, h=3.6, tex='plaster', color=0xd8cfb8, doors=[door('s', -4, 1.8), door('w', 2, 1.8)], windows=[door('s', 4, 2.4), door('n', -3, 2.4), door('n', 4, 2.4)],
              walls=[dict(x1=-8, z1=0, x2=3, z2=0, doors=[dict(at=-4, w=1.4)]), dict(x1=3, z1=-5, x2=3, z2=5, doors=[dict(at=2, w=1.4)])], floor='wood', floorColor=0x8a7a68, lamp=16, sign=dict(text='DISPATCH', side='s', at=-4)))
B.append(dict(id='barracks', x=55, z=-12, w=18, d=9, h=3.4, tex='plaster', color=0x9aa080, doors=[door('n', -5, 1.8), door('s', 5, 1.8), door('w', 0, 1.8)], windows=[door('s', -4, 2.0), door('n', 4, 2.0)],
              walls=[dict(x1=5, z1=-4.5, x2=5, z2=4.5, doors=[dict(at=-1.5, w=1.4)])], floor='wood', floorColor=0x7a6a58, lamp=14, sign=dict(text='BARRACKS', side='n', at=-5)))
B.append(dict(id='armory', x=-20, z=28, w=9, d=7, h=3.2, tex='concrete', color=0xa8a49a, doors=[door('n', 0, 1.8)], windows=[door('e', 0, 1.6)], floor='concrete', lamp=10, sign=dict(text='SUPPLY', side='n', at=0)))
B.append(dict(id='warehouse2', x=62, z=32, w=22, d=14, h=6.5, tex='metal', color=0x8a9098, doors=[door('w', 0, 3.6), door('n', 5, 3.2)], windows=[], roofColor=0x585d62, lamp=18, skylight=True, sign=dict(text='WAREHOUSE 2', side='n', at=5)))
B.append(dict(id='bay', x=86, z=0, w=18, d=10, h=5, tex='metal', color=0x888888, doors=[], open=True, lamp=0, shadow=False, roofColor=0x4a4f55))
B.append(dict(id='gatehouse', x=-96, z=-9, w=3.4, d=3.4, h=2.8, tex='plaster', color=0xa8a090, doors=[door('s', 0, 1.2)], windows=[door('e', 0, 1.6), door('w', 0, 1.6)], shadow=False))
L['shadowZones'] += [dict(x=-8, z=22, w=14, d=6), dict(x=-92, z=38, w=10, d=3), dict(x=20, z=-10, w=20, d=6)]

# ---------- interiors
for i, x in enumerate([-70, -64, -58, -52]):
    for z in (-49, -41):
        if not (x == -52 and z == -49): prop('shelf', x, z, w=2.4, rot=0)
prop('pallet', -66, -45, n=3); prop('pallet', -61, -44, n=2); prop('pallet', -56, -46, n=3); prop('crates', -71.5, -45, n=4); prop('barrel', -48.8, -50); prop('barrel', -48.8, -49.2)
# security office: terminal room (east), guard desk room (west)
prop('desk', -69.5, -9, w=2.2, d=0.9); prop('monitor', -69.5, -9.1, color=0x40ff90); prop('cabinet', -77, -15); prop('cabinet', -77, -14.4)
prop('terminal', -72.4, -15.5, id='camera_terminal', color=0x40a0ff, rot=0); prop('desk', -72.4, -15.9, w=2.4, d=0.9)
prop('bench', -76, -8.5, w=2)
# dispatch: yard master's room (east), main room (west)
prop('desk', 41, -50, w=2.4, d=1.0); prop('terminal', 41, -50.3, id='ignition_codes', color=0xffc040); prop('cabinet', 42.6, -52.7); prop('cabinet', 43.2, -52.7); prop('table', 31, -46.5, w=3, d=1.2)
prop('desk', 29, -52, w=1.8, d=0.8); prop('monitor', 29, -52.1); prop('cabinet', 27.2, -43.5); prop('cabinet', 27.8, -43.5)
# barracks: bunks and lockers
for x in (47.5, 52.9, 55.5): prop('bunk', x, -15.3, rot=0)
for x in (47.5, 50.1, 52.7): prop('bunk', x, -8.8, rot=0)
prop('locker', 60, -15.7, n=5); prop('table', 51, -9, w=2, d=1); prop('bench', 51, -7.8, w=2)
# armory
prop('shelf', -24, 30.7, w=2.4); prop('shelf', -21, 30.7, w=2.4); prop('crates', -16.9, 26, n=3); prop('barrel', -17, 30.5)
# warehouse 2
for z in (27, 31): prop('pallet', 54, z, n=2)
prop('crates', 58, 28.5, n=5); prop('shelf', 66, 38.2, w=2.4); prop('shelf', 70, 38.2, w=2.4); prop('container', 62, 36, rot=0)
prop('pallet', 68, 28, n=3); prop('barrel', 72, 29); prop('barrel', 72.7, 29.5)
# truck bay
prop('truck', 86, 0, rot=PI, id='supply_truck'); prop('barrier', 96, 6); prop('barrier', 96, -6); prop('crates', 78, -4, n=2); prop('barrel', 92, -6.5); prop('lightpole', 78, 5.5, h=5)
# gate booth props and barriers
prop('barrier', -95, -3.4, rot=PI/2); prop('barrier', -95, 3.4, rot=PI/2); prop('sandbags', -92, 0, rot=PI/2); prop('lightpole', -98, 7, h=8); prop('lightpole', -98, -7, h=8)

# ---------- rail line (z=38) with wagons parked in the fence gap and along the siding
L['rails'] += [dict(x1=-125, x2=100, z=38), dict(x1=-125, x2=-20, z=44)]
prop('wagon', -97, 38, v='flat', color=0x6a4a30)          # plugs the fence gap: crawl under it
prop('wagon', -81, 38, v='box', color=0x6a3a2a); prop('wagon', -64, 38, v='tank', color=0x585860); prop('wagon', -47, 38, v='box', color=0x3a4a5a)
prop('wagon', 30, 38, v='box', color=0x7a5a2a); prop('wagon', 46, 38, v='flat', color=0x5a5a4a)
prop('wagon', -70, 44, v='box', color=0x4a3a3a); prop('wagon', -54, 44, v='tank', color=0x6a6a64)
prop('crane', 10, 38, w=12); prop('lightpole', -30, 41, h=9); prop('lightpole', 10, 41, h=9); prop('lightpole', 55, 41, h=9)

# ---------- container yard (maze in the middle) and fuel farm
rows = [(-22, -26, 0), (-8, -26, 0), (8, -26, 0), (24, -26, 0), (-15, -18, 0), (0, -14, PI/2), (18, -17, 0), (-24, 4, 0), (-10, 8, 0), (6, 10, 0), (22, 8, 0), (-16, 16, PI/2), (30, 14, 0), (14, 20, 0)]
for (x, z, r) in rows: prop('container', x, z, rot=r, n=1 + (int(abs(x * 3 + z)) % 3 == 0))
prop('container', 70, -28, rot=PI/2, n=2); prop('container', 70, -18, rot=PI/2, n=1); prop('container', 78, -26, rot=PI/2, n=1); prop('container', 40, 6, rot=0, n=2)
prop('tank', -45, 54, w=4.5, h=8); prop('tank', -35, 56, w=4.5, h=8); prop('tank', -26, 55, w=3.2, h=6, color=0xd8c8a8)
prop('barrier', -40, 49, rot=PI/2); prop('barrier', -30, 49); prop('barrel', -30, 52); prop('barrel', -29.2, 52.4); prop('barrel', -29.6, 51.4)
for (x, z) in [(-40, -8), (-30, 12), (14, -34), (50, 2), (28, 24), (-10, -40), (82, -20), (85, 22)]: prop('barrel', x, z); prop('barrel', x + 0.7, z + 0.4)
for (x, z) in [(-88, -30), (-88, 22), (20, -62), (80, -58), (76, 58), (-10, 62)]: prop('crates', x, z, n=3 + int(abs(x) % 3))
for (x, z) in [(-82, 0), (-50, 8), (-5, 6), (25, 3), (45, -4), (70, 8)]: prop('lightpole', x, z + (6.5 if z >= 0 else -6.5), h=9)
for (x, z) in [(-15, 36), (-35, -30), (10, -58), (52, -30), (-85, 14)]: prop('lightpole', x, z, h=8)
for (x, z, r) in [(-8, 50, 0), (8, -2, PI/2), (-45, -20, PI/2), (35, -20, 0), (75, 10, PI/2)]: prop('barrier', x, z, rot=r)

# ---------- towers (guards stand on top; platform top = h + 0.1)
L['towers'] += [dict(x=0, z=-66, h=9, searchlight=True), dict(x=92, z=-34, h=7, searchlight=True), dict(x=-98, z=13, h=6), dict(x=-98, z=-13, h=6)]

# ---------- outside the fence: trees, bushes and rocks on the approach
import random; random.seed(4)
for _ in range(70):
    side = random.choice(['w', 'n', 'e']); 
    x = random.uniform(-150, -104) if side == 'w' else random.uniform(-110, 120) if side == 'n' else random.uniform(106, 150)
    z = random.uniform(-110, 100) if side != 'n' else random.uniform(-110, -76)
    if abs(z) < 8 and x < -100: continue
    if math.hypot(x + 148, z + 14) < 14: continue
    prop(random.choice(['tree', 'tree', 'bush', 'rock']), x, z, rot=random.random() * 6.28, w=random.uniform(0.8, 1.8))
for (x, z) in [(-112, -10), (-112, 10)]: prop('barrel', x, z); 
prop('block', -108, 7, w=1.5, h=0.9, d=1.0)

# ---------- guards: 14 (2 gate, sniper, rifleman, 6 patrols, 3 barracks, officer)
Gd = L['guards']
Gd.append(dict(x=-93.5, z=-3.5, yaw=PI/2)); Gd.append(dict(x=-93.5, z=3.5, yaw=PI/2))
Gd.append(dict(x=0, z=-66, y=9.1, role='sniper', yaw=PI)); Gd.append(dict(x=92, z=-34, y=7.1, yaw=PI/2 + 0.4))
Gd.append(dict(x=-85, z=-25, route=[[-85, -25], [-45, -25], [-42, -62], [-85, -62]]))
Gd.append(dict(x=-85, z=4, route=[[-85, 4], [-20, 4], [45, 4], [-20, -4]]))
Gd.append(dict(x=-50, z=30, route=[[-50, 31], [40, 31], [40, 46], [-50, 46]]))
Gd.append(dict(x=-20, z=-22, route=[[-20, -22], [30, -22], [30, 22], [-20, 22]]))
Gd.append(dict(x=72, z=-30, route=[[72, -34], [80, 20], [60, 22]]))
Gd.append(dict(x=-80, z=60, route=[[-80, 62], [88, 62]]))
Gd.append(dict(x=50, z=-12, yaw=0.5)); Gd.append(dict(x=61, z=-12, yaw=-0.4)); Gd.append(dict(x=55, z=-9, yaw=PI))
Gd.append(dict(x=38, z=-48, role='officer', route=[[38, -48], [43, -48]]))
L['reinforcements'] = [dict(x=62, z=-8), dict(x=64, z=-12), dict(x=98, z=8)]

# ---------- cameras (3)
L['cameras'] = [dict(x=-88, y=5.5, z=12, yaw=-PI/2, sweep=0.9), dict(x=-30, y=6, z=62, yaw=0, sweep=0.9), dict(x=96, y=5.5, z=10, yaw=PI/2, sweep=0.8)]

# ---------- loot crates
C = L['crates']
C.append(dict(x=-111, z=7.5, rot=0, weapon='pistol', rounds=16, label='PISTOL AMMO'))
C.append(dict(x=-22.5, z=26.2, rot=0, weapon='rifle', rounds=60, label='RIFLE'))
C.append(dict(x=-17.8, z=28.8, rot=PI/2, weapon='smg', rounds=75, grenades=2, label='SMG + NADES'))
C.append(dict(x=45, z=-44, rot=0, rounds=24, grenades=1, label='AMMO + NADE'))
C.append(dict(x=64.5, z=-14.6, rot=PI, weapon='shotgun', rounds=18, label='SHOTGUN'))
C.append(dict(x=75, z=30, rot=0, rounds=30, label='AMMO'))
C.append(dict(x=-74, z=-48.3, rot=PI/2, rounds=24, grenades=1, label='AMMO + NADE'))

L['dummies'] = [[-113, -4], [-116, 12], [-118, -12]]
json.dump(L, open('public/level/iron-rail.json', 'w'), indent=1)
print(len(P), 'props', len(L['guards']), 'guards')
