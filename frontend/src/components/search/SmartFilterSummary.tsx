import React from 'react';
import { ArrowUpDown, LayoutGrid, List } from 'lucide-react';
import { CategoryFilterBar } from './CategoryFilterBar';
import { ActiveFilterChips } from './ActiveFilterChips';

interface SmartFilterSummaryProps {
  query: string;
  totalResults: number;
  elapsedMs: number;
  currentCategory: string;
  onSelectCategory: (categoryId: string) => void;
  selectedFormats: string[];
  onToggleFormat: (ext: string) => void;
  onSelectAllFormats: (exts: string[]) => void;
  onClearCategoryFormats: (exts: string[]) => void;
  onClearAllFilters: () => void;
  sortBy: string;
  onSortChange: (sort: 'relevance' | 'date_desc' | 'date_asc' | 'size_desc' | 'size_asc' | 'name') => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  isVisualQuery?: boolean;
}

export const SmartFilterSummary: React.FC<SmartFilterSummaryProps> = ({
  query,
  totalResults,
  elapsedMs,
  currentCategory,
  onSelectCategory,
  selectedFormats,
  onToggleFormat,
  onSelectAllFormats,
  onClearCategoryFormats,
  onClearAllFilters,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  isVisualQuery = false,
}) => {
  return (
    <div className="relative z-40 w-full max-w-6xl mx-auto px-4 py-3 space-y-2.5 bg-white border border-gray-200 rounded-2xl backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
      {/* Top Row: Query Context + Search Mode Badge + Result Count + Controls */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        {/* Left: Query & Mode info */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-gray-500">
            <span className="text-gray-500 font-medium">
              {query === '*' || !query ? 'Browsing:' : 'Search:'}
            </span>
            <span className="font-semibold text-gray-900 truncate max-w-xs">
              {query === '*' || !query
                ? currentCategory === 'ALL'
                  ? 'All Files'
                  : currentCategory.charAt(0) + currentCategory.slice(1).toLowerCase()
                : query}
            </span>
          </div>

          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-900/[0.05] text-gray-700 border border-gray-200 text-[11px] font-medium tracking-wide">
            {query === '*' || !query
              ? 'Library Browse'
              : isVisualQuery
              ? 'Visual Search'
              : 'Indexed Search'}
          </span>

          <span className="text-xs font-mono font-medium text-gray-500 bg-gray-900/[0.04] px-2.5 py-0.5 rounded-full border border-gray-200">
            {totalResults.toLocaleString()} results
            {elapsedMs > 0 && <span className="text-gray-500 ml-1.5">({elapsedMs.toFixed(0)}ms)</span>}
          </span>
        </div>

        {/* Right: Sort By + View Mode Toggle */}
        <div className="flex items-center gap-2 text-xs">
          {/* Sort By Dropdown */}
          <div className="flex items-center gap-1.5 bg-gray-900/[0.04] border border-gray-200 rounded-xl px-2.5 py-1.5 text-gray-700 hover:border-gray-300 transition-colors">
            <ArrowUpDown className="w-3.5 h-3.5 text-gray-500" />
            <span className="text-gray-500">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as any)}
              className="bg-transparent text-gray-900 font-medium outline-none cursor-pointer text-xs pr-1"
            >
              <option value="relevance" className="bg-white text-gray-900">Relevance</option>
              <option value="date_desc" className="bg-white text-gray-900">Newest First</option>
              <option value="date_asc" className="bg-white text-gray-900">Oldest First</option>
              <option value="size_desc" className="bg-white text-gray-900">Largest Size</option>
              <option value="size_asc" className="bg-white text-gray-900">Smallest Size</option>
              <option value="name" className="bg-white text-gray-900">Filename A-Z</option>
            </select>
          </div>

          {/* Grid / List View Toggle Buttons */}
          <div className="flex items-center p-0.5 rounded-xl bg-gray-900/[0.04] border border-gray-200">
            <button
              type="button"
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'grid'
                  ? 'bg-gray-900/20 text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-900'
              }`}
              title="Grid View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'list'
                  ? 'bg-gray-900/20 text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-900'
              }`}
              title="List View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Middle Row: Primary Category Filter Buttons with Dropdowns */}
      <div className="pt-1 border-t border-gray-200 relative z-40">
        <CategoryFilterBar
          currentCategory={currentCategory}
          onSelectCategory={onSelectCategory}
          selectedFormats={selectedFormats}
          onToggleFormat={onToggleFormat}
          onSelectAllFormats={onSelectAllFormats}
          onClearCategoryFormats={onClearCategoryFormats}
        />
      </div>

      {/* Bottom Row: Active Filter Chips */}
      <ActiveFilterChips
        currentCategory={currentCategory}
        onResetCategory={() => onSelectCategory('ALL')}
        selectedFormats={selectedFormats}
        onRemoveFormat={onToggleFormat}
        onClearAll={onClearAllFilters}
      />
    </div>
  );
};
