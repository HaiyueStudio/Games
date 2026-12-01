export type WeaponId = 'rifle' | 'pistol' | 'sniper';
export const WEAPONS = {
  rifle: { title:'AK-47', magazine:30, reserve:120, interval:.105, reload:2.35, damage:29, spread:.012, range:100, speed:5.3 },
  pistol: { title:'M1911', magazine:12, reserve:60, interval:.23, reload:1.4, damage:25, spread:.009, range:65, speed:6.1 },
  sniper: { title:'SVD', magazine:5, reserve:25, interval:1.25, reload:3, damage:95, spread:.0015, range:140, speed:4.3 },
} as const;
