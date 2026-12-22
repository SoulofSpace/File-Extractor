import React from 'react';
import { X, RotateCcw } from 'lucide-react';

interface ActiveFilterChipsProps {
  currentCategory: string;
  onResetCategory: () => void;
  selectedFormats: string[];
  onRemoveFormat: (ext: string) => void;
  onClearAll: () => void;
}

export const ActiveFilterChips: React.FC<ActiveFilterChipsProps> = ({
  currentCategory,
  onResetCategory,
  selectedFormats,
  onRemoveFormat,
  onClearAll,
}) => {
  const hasCategoryFilter = currentCategory.toUpperCase() !== 'ALL';
  const hasFormatFilters = selectedFormats.length > 0;

  if (!hasCategoryFilter && !hasFormatFilters) return null;

  return (
    <div className="flex items-center gap-2 flex-wrap pt-2 text-xs">
      <span className="text-gray-500 font-medium">Active:</span>

      {/* Category chip */}
      {hasCategoryFilter && (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gray-900/10 text-gray-900 border border-gray-200 text-xs font-medium backdrop-blur-md">
          <span>{currentCategory}</span>
          <button
            type="button"
            onClick={onResetCategory}
            className="text-gray-500 hover:text-gray-900 p-0.5 rounded hover:bg-gray-900/10 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}

      {/* Format extension chips */}
      {selectedFormats.map((ext) => (
        <span
          key={ext}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-600 border border-blue-500/25 text-xs font-mono font-medium backdrop-blur-md"
        >
          <span>.{ext.toUpperCase()}</span>
          <button
            type="button"
            onClick={() => onRemoveFormat(ext)}
            className="text-blue-600 hover:text-gray-900 p-0.5 rounded hover:bg-gray-900/10 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}

      {/* Clear all button */}
      <button
        type="button"
        onClick={onClearAll}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-900/5 transition-colors font-medium text-xs"
      >
        <RotateCcw className="w-3 h-3" />
        <span>Clear all</span>
      </button>
    </div>
  );
};
