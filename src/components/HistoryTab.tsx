import { useMemo, useState } from 'react';
import { Coins, Gem, Trash2, Volume2 } from 'lucide-react';
import type { BroadcastRecord, BroadcastSettings } from '../types';
import { formatRmbForDisplay } from '../core/calc';

interface HistoryTabProps {
  history: BroadcastRecord[];
  settings: BroadcastSettings;
  onReplayRecord: (record: BroadcastRecord) => void;
  onClearHistory: () => void;
}

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
}

export function HistoryTab({
  history,
  settings,
  onReplayRecord,
  onClearHistory,
}: HistoryTabProps) {
  const [filter, setFilter] = useState<'all' | 'real' | 'test'>('all');

  const realRecords = useMemo(() => history.filter((r) => !r.isTest), [history]);
  const sumDiamonds = useMemo(
    () => realRecords.reduce((acc, r) => acc + r.deltaDiamonds, 0),
    [realRecords],
  );
  const sumRmb = useMemo(
    () => realRecords.reduce((acc, r) => acc + r.convertedRmb, 0),
    [realRecords],
  );

  const visible = useMemo(() => {
    return history.filter((r) => {
      if (filter === 'real') return !r.isTest;
      if (filter === 'test') return Boolean(r.isTest);
      return true;
    });
  }, [history, filter]);

  return (
    <>
      <div className="bento-quad" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        <section className="fl-card fl-card-tight">
          <div className="fl-card-label">实际到账次数</div>
          <div className="quad-big tabular" style={{ marginTop: 6 }}>
            {realRecords.length}
          </div>
        </section>
        <section className="fl-card fl-card-tight">
          <div className="fl-card-label">流水累计钻石</div>
          <div className="quad-big tabular" style={{ marginTop: 6 }}>
            {sumDiamonds.toLocaleString('zh-CN')}
          </div>
        </section>
        <section className="fl-card fl-card-tight">
          <div className="fl-card-label">流水折合元</div>
          <div className="quad-big tabular" style={{ marginTop: 6 }}>
            ¥{formatRmbForDisplay(sumRmb)}
          </div>
        </section>
      </div>

      <section className="fl-card">
        <div className="fl-card-head">
          <div className="pill-tabs" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className={`pill-tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              全部 ({history.length})
            </button>
            <button
              type="button"
              className={`pill-tab ${filter === 'real' ? 'active' : ''}`}
              onClick={() => setFilter('real')}
            >
              实际到账 ({realRecords.length})
            </button>
            <button
              type="button"
              className={`pill-tab ${filter === 'test' ? 'active' : ''}`}
              onClick={() => setFilter('test')}
            >
              试听 ({history.length - realRecords.length})
            </button>
          </div>
          {history.length > 0 && (
            <button type="button" className="fl-btn sm danger" onClick={onClearHistory}>
              <Trash2 size={13} />
              清空记录
            </button>
          )}
        </div>

        {visible.length === 0 ? (
          <div className="empty-box">
            暂无播报流水。开启监听后，每隔 {settings.intervalMinutes} 分钟的新增收益播报会按时间倒序保留在此。
          </div>
        ) : (
          <div className="clean-list">
            {visible.map((rec) => (
              <div key={rec.id} className="clean-row" style={{ alignItems: 'flex-start' }}>
                <div className="row-icon-badge" style={{ marginTop: 2 }}>
                  {rec.unit === 'diamond' ? <Gem size={15} /> : <Coins size={15} />}
                </div>
                <div className="row-body">
                  <div className="row-title">「{rec.speechText}」</div>
                  <div className="row-sub tabular">
                    <span>{formatDateTime(rec.timestamp)}</span>
                    <span>+{rec.deltaDiamonds.toLocaleString('zh-CN')} 钻石</span>
                    <span>
                      ¥{formatRmbForDisplay(rec.convertedRmb)}
                      {rec.multiplierApplied !== null ? ` (×${rec.multiplierApplied})` : ''}
                    </span>
                    {rec.isTest && <span className="soft-pill warn">试听</span>}
                  </div>
                  {rec.modDeltas.length > 0 && (
                    <div className="chip-row" style={{ marginTop: 6 }}>
                      {rec.modDeltas.map((d) => (
                        <span key={d.modId} className="soft-pill primary tabular">
                          {d.modName} +{d.deltaDiamonds}钻
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="fl-icon-btn"
                  onClick={() => onReplayRecord(rec)}
                  title="重播"
                >
                  <Volume2 size={15} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
