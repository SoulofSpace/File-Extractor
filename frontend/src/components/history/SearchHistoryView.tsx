import { Search, Trash2 } from 'lucide-react';
import { SearchHistoryItem } from '../../api/types';

interface SearchHistoryViewProps {
  history: SearchHistoryItem[];
  onSelectQuery: (query: string) => void;
  onClearHistory: () => void;
}

export const SearchHistoryView: React.FC<SearchHistoryViewProps> = ({
  history,
  onSelectQuery,
  onClearHistory,
}) => {
  return (
    <div className="w-full max-w-4xl mx-auto space-y-6 p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 tracking-tight">Recent Searches</h2>
          <p className="text-xs text-gray-500 mt-1">
            Privacy-preserving local query history stored offline.
          </p>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gray-900/[0.05] hover:bg-red-500/10 text-gray-500 hover:text-red-600 border border-gray-200 hover:border-red-500/20 text-xs font-medium transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        )}
      </div>

      <div className="space-y-2">
        {history.map((item) => (
          <div
            key={item.id}
            onClick={() => onSelectQuery(item.query)}
            className="flex items-center justify-between p-3.5 rounded-2xl bg-gray-900/[0.03] border border-gray-200 hover:bg-gray-900/[0.07] hover:border-gray-200 cursor-pointer transition-all duration-150 select-none group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="p-2 rounded-xl bg-gray-900/[0.04] text-gray-500 group-hover:text-blue-600 transition-colors">
                <Search className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="font-semibold text-gray-900 text-sm block truncate group-hover:text-blue-600 transition-colors">
                  {item.query}
                </span>
                <span className="text-[11px] text-gray-500 block">
                  {item.created_at ? new Date(item.created_at).toLocaleString() : '—'}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="text-xs font-mono text-gray-500 bg-gray-900/[0.04] px-2 py-0.5 rounded-md border border-gray-200">
                {item.result_count} results
              </span>
              {item.latency_ms > 0 && (
                <span className="text-[11px] font-mono text-gray-500">
                  {item.latency_ms}ms
                </span>
              )}
            </div>
          </div>
        ))}

        {history.length === 0 && (
          <div className="p-12 text-center text-gray-500 text-xs rounded-2xl bg-gray-900/[0.01] border border-gray-200">
            No search history yet. Searches you perform will appear here.
          </div>
        )}
      </div>
    </div>
  );
};
