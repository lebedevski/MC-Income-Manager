import { useMemo, useState } from 'react';
import { Check, CheckSquare, Gem, RefreshCw, Search, Square } from 'lucide-react';
import type { ModItem } from '../types';

interface ModsTabProps {
  mods: ModItem[];
  selectedIds: string[];
  loading: boolean;
  onToggleMod: (modId: string) => void;
  onSetSelectedIds: (ids: string[]) => void;
  onRefreshMods: () => Promise<void>;
}

type PlatformFilter = 'all' | 'pe' | 'lobby' | 'comp';

export function ModsTab({
  mods,
  selectedIds,
  loading,
  onToggleMod,
  onSetSelectedIds,
  onRefreshMods,
}: ModsTabProps) {
  const [query, setQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>('all');

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredMods = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mods.filter((m) => {
      if (platformFilter === 'pe' && m.platform !== 'pe') return false;
      if (platformFilter === 'comp' && m.platform !== 'comp') return false;
      if (platformFilter === 'lobby' && !m.hasLobbyChannel) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q);
    });
  }, [mods, query, platformFilter]);

  const handleSelectAllFiltered = () => {
    const next = new Set(selectedIds);
    for (const m of filteredMods) next.add(m.id);
    onSetSelectedIds(Array.from(next));
  };

  const handleSelectPaidDiamondOnly = () => {
    const paidIds = mods
      .filter((m) => m.priceType === 'diamond' || m.hasLobbyChannel || m.price > 0)
      .map((m) => m.id);
    onSetSelectedIds(paidIds);
  };

  return (
    <section className="fl-card">
      <div className="fl-card-head" style={{ marginBottom: 14 }}>
        <div>
          <div className="pref-title tabular">
            已选择 {selectedIds.length} / {mods.length} 个已上架作品
          </div>
          <div className="pref-desc">
            支持多选，自动合并同作品普通销售与 PE 联机大厅内购流水
          </div>
        </div>
        <button
          type="button"
          className="fl-btn sm"
          onClick={onRefreshMods}
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          刷新
        </button>
      </div>

      <div className="search-pill">
        <Search size={16} color="var(--text-3)" />
        <input
          type="text"
          placeholder="搜索模组名称或 46 ID..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div className="chip-row">
          {(
            [
              ['all', '全部'],
              ['pe', '手游 PE'],
              ['lobby', '联机大厅'],
              ['comp', '端游 PC'],
            ] as Array<[PlatformFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`fl-chip ${platformFilter === key ? 'active' : ''}`}
              onClick={() => setPlatformFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="chip-row">
          <button type="button" className="fl-btn sm" onClick={handleSelectAllFiltered}>
            <CheckSquare size={13} />
            全选当前
          </button>
          <button type="button" className="fl-btn sm" onClick={handleSelectPaidDiamondOnly}>
            <Gem size={13} />
            仅钻石付费
          </button>
          <button type="button" className="fl-btn sm" onClick={() => onSetSelectedIds([])}>
            <Square size={13} />
            清空
          </button>
        </div>
      </div>

      {filteredMods.length === 0 ? (
        <div className="empty-box">
          {mods.length === 0
            ? '未查询到已上架作品（已自动过滤未上架作品与免费前置模组）'
            : '没有匹配筛选条件的模组'}
        </div>
      ) : (
        <div className="mods-grid">
          {filteredMods.map((mod) => {
            const isSelected = selectedSet.has(mod.id);
            const priceLabel =
              mod.priceType === 'diamond' || mod.price > 0
                ? `${mod.price} 钻石`
                : mod.priceType === 'point'
                  ? '绿宝石'
                  : mod.hasLobbyChannel
                    ? '大厅内购'
                    : '免费';

            return (
              <button
                key={`${mod.platform}:${mod.id}`}
                type="button"
                className={`mod-node ${isSelected ? 'selected' : ''}`}
                onClick={() => onToggleMod(mod.id)}
              >
                <span className="mod-check">
                  <Check size={14} strokeWidth={3} />
                </span>

                <div className="row-body">
                  <div className="row-title">{mod.name}</div>
                  <div className="row-sub tabular" style={{ marginTop: 4 }}>
                    <span className={`soft-pill ${mod.platform === 'pe' ? 'primary' : 'ok'}`}>
                      {mod.platform === 'pe' ? '手游 PE' : '端游 PC'}
                    </span>
                    {mod.hasLobbyChannel && <span className="soft-pill warn">联机大厅</span>}
                    <span className="soft-pill">{priceLabel}</span>
                    <span style={{ color: 'var(--text-3)' }}>#{mod.id}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
