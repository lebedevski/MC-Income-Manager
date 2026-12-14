import type { DeveloperProfile, ModIncomeSnapshot, ModItem } from '../types';

export const DEMO_PROFILE: DeveloperProfile = {
  nickname: '方块工坊（演示账号）',
  headImg: null,
  level: 5,
  onSaleItemCount: 5,
  unExtractIncome: '1284.50',
  isDemo: true,
};

export const DEMO_MODS: ModItem[] = [
  {
    id: '468001001',
    name: '星陨空岛生存 · 终极版',
    platform: 'pe',
    hasNormalChannel: true,
    hasLobbyChannel: false,
    price: 600,
    priceType: 'diamond',
    status: 'online',
    onlineTime: '2026-05-12',
  },
  {
    id: '468001002',
    name: '机甲纪元：泰坦觉醒',
    platform: 'pe',
    hasNormalChannel: true,
    hasLobbyChannel: true,
    price: 1000,
    priceType: 'diamond',
    status: 'online',
    onlineTime: '2026-07-03',
  },
  {
    id: '468001003',
    name: '幻想魔法学院 · 联机大厅',
    platform: 'pe',
    hasNormalChannel: false,
    hasLobbyChannel: true,
    price: 300,
    priceType: 'diamond',
    status: 'online',
    onlineTime: '2026-09-18',
  },
  {
    id: '468001004',
    name: '光影水反材质包 Pro',
    platform: 'comp',
    hasNormalChannel: true,
    hasLobbyChannel: false,
    price: 300,
    priceType: 'diamond',
    status: 'online',
    onlineTime: '2026-02-21',
  },
  {
    id: '468001005',
    name: '免费装饰家具包',
    platform: 'pe',
    hasNormalChannel: true,
    hasLobbyChannel: false,
    price: 0,
    priceType: 'free',
    status: 'online',
    onlineTime: '2025-11-08',
  },
];

/**
 * Stateful in-memory simulator for Demo Mode so users can experience the entire
 * multi-mod selection, periodic polling, delta calculation, and voice broadcast flow
 * without needing to sign in first.
 */
export class DemoIncomeSimulator {
  private totals: Record<string, { diamonds: number; orders: number }> = {
    '468001001': { diamonds: 1800, orders: 3 },
    '468001002': { diamonds: 4000, orders: 4 },
    '468001003': { diamonds: 1500, orders: 5 },
    '468001004': { diamonds: 600, orders: 2 },
    '468001005': { diamonds: 0, orders: 0 },
  };
  private seq = 1;

  /** Optionally inject new simulated orders into selected mods before reading snapshots */
  simulateOrders(selectedMods: ModItem[], guaranteedOrder = false): void {
    const paidMods = selectedMods.filter((m) => m.price > 0 || m.hasLobbyChannel);
    if (paidMods.length === 0) return;

    let added = false;
    for (const mod of paidMods) {
      const chance = guaranteedOrder ? 0.6 : 0.45;
      if (Math.random() < chance) {
        const unitPrice = mod.price > 0 ? mod.price : 300;
        const count = Math.random() < 0.25 ? 2 : 1;
        const cur = this.totals[mod.id] ?? { diamonds: 0, orders: 0 };
        this.totals[mod.id] = {
          diamonds: cur.diamonds + unitPrice * count,
          orders: cur.orders + count,
        };
        added = true;
      }
    }

    if (guaranteedOrder && !added) {
      const target = paidMods[Math.floor(Math.random() * paidMods.length)];
      const unitPrice = target.price > 0 ? target.price : 300;
      const cur = this.totals[target.id] ?? { diamonds: 0, orders: 0 };
      this.totals[target.id] = {
        diamonds: cur.diamonds + unitPrice,
        orders: cur.orders + 1,
      };
    }
  }

  getSnapshots(selectedMods: ModItem[]): ModIncomeSnapshot[] {
    const nowIso = new Date().toISOString();
    return selectedMods.map((mod) => {
      const cur = this.totals[mod.id] ?? { diamonds: 0, orders: 0 };
      const orders = Array.from({ length: cur.orders }, (_, idx) => ({
        orderId: `DEMO-${mod.id}-${idx + 1}`,
        productName: mod.name,
        price: mod.price > 0 ? mod.price : 300,
        priceType: 'diamond',
        shipTime: nowIso,
        refundStatus: 'normal',
      }));
      this.seq += 1;
      return {
        modId: mod.id,
        modName: mod.name,
        platform: mod.platform,
        todayDiamonds: cur.diamonds,
        todayPoints: 0,
        orderCount: cur.orders,
        orders,
      };
    });
  }
}
