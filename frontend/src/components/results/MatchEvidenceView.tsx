import React from 'react';
import { Eye, Brain, FileSearch, Sparkles, AlertCircle, CheckCircle2 } from 'lucide-react';
import { MatchEvidence } from '../../api/types';

interface MatchEvidenceViewProps {
  evidence?: MatchEvidence;
  compact?: boolean;
}

const safeNum = (val: any): number => {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (typeof val === 'string') {
    const n = parseFloat(val);
    return isNaN(n) ? 0 : n;
  }
  return 0;
};

export const MatchEvidenceView: React.FC<MatchEvidenceViewProps> = ({ evidence, compact = false }) => {
  if (!evidence) return null;

  const clipScore = safeNum(evidence.CLIP ?? evidence.clip_similarity);
  const sbertScore = safeNum(evidence.SBERT ?? evidence.sbert_similarity);
  const bm25Score = safeNum(evidence.BM25 ?? evidence.bm25_score);
  const ocrScore = safeNum(evidence.OCR);
  const coordScore = safeNum(evidence.coordination ?? evidence.coordination_score);
  const contraPenalty = safeNum(evidence.contradiction ?? evidence.contradiction_penalty);

  const subjectMatch = safeNum(evidence.subject_match);
  const attributeMatch = safeNum(evidence.attribute_match);
  const clothingMatch = safeNum(evidence.clothing_match);
  const objectMatch = safeNum(evidence.object_match);

  const hasCompositional =
    subjectMatch > 0 ||
    attributeMatch > 0 ||
    clothingMatch > 0 ||
    objectMatch > 0 ||
    coordScore > 0;

  if (compact) {
    return (
      <div className="flex items-center gap-1.5 flex-wrap text-xs text-gray-500">
        {clipScore > 0.25 && (
          <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 border border-blue-500/20 font-medium">
            <Eye className="w-2.5 h-2.5" /> Visual {(clipScore * 100).toFixed(0)}%
          </span>
        )}
        {sbertScore > 0.3 && (
          <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 border border-blue-500/20 font-medium">
            <Brain className="w-2.5 h-2.5" /> Semantic {(sbertScore * 100).toFixed(0)}%
          </span>
        )}
        {bm25Score > 0.1 && (
          <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-green-500/10 text-green-700 border border-green-500/20 font-medium">
            <FileSearch className="w-2.5 h-2.5" /> Text Match
          </span>
        )}
        {coordScore > 0.3 && (
          <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 border border-blue-500/20 font-medium">
            <Sparkles className="w-2.5 h-2.5" /> Coordinated
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3.5 rounded-xl bg-gray-900/[0.03] border border-gray-200 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-gray-900 tracking-wide uppercase text-[11px] flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-blue-600" />
          Why This Matched (AI Reasoning)
        </span>
        {coordScore > 0 && (
          <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-600 border border-blue-500/25">
            Coordination: {(coordScore * 100).toFixed(0)}%
          </span>
        )}
      </div>

      {/* Compositional Tuple Roles */}
      {hasCompositional && (
        <div className="grid grid-cols-2 gap-1.5 py-1">
          {subjectMatch > 0 && (
            <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-gray-900/[0.03] border border-gray-200">
              <span className="text-gray-500">Subject</span>
              <span className="font-mono text-green-700 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {(subjectMatch * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {attributeMatch > 0 && (
            <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-gray-900/[0.03] border border-gray-200">
              <span className="text-gray-500">
                {evidence.bound_attribute_match ? 'Bound Attribute' : 'Ambient Color'}
              </span>
              <span className="font-mono text-blue-600 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {(attributeMatch * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {clothingMatch > 0 && (
            <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-gray-900/[0.03] border border-gray-200">
              <span className="text-gray-500">Clothing/Outfit</span>
              <span className="font-mono text-blue-600 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {(clothingMatch * 100).toFixed(0)}%
              </span>
            </div>
          )}
          {objectMatch > 0 && (
            <div className="flex items-center justify-between px-2.5 py-1 rounded-lg bg-gray-900/[0.03] border border-gray-200">
              <span className="text-gray-500">Target Object</span>
              <span className="font-mono text-amber-700 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {(objectMatch * 100).toFixed(0)}%
              </span>
            </div>
          )}
        </div>
      )}

      {/* Retrieval Channel Signals */}
      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-gray-200 text-[11px] font-mono">
        <div className="flex items-center justify-between text-gray-500">
          <span>CLIP Vision:</span>
          <span className="text-gray-800">{clipScore.toFixed(3)}</span>
        </div>
        <div className="flex items-center justify-between text-gray-500">
          <span>SBERT Text:</span>
          <span className="text-gray-800">{sbertScore.toFixed(3)}</span>
        </div>
        <div className="flex items-center justify-between text-gray-500">
          <span>BM25 Lexical:</span>
          <span className="text-gray-800">{bm25Score.toFixed(3)}</span>
        </div>
        {ocrScore > 0 && (
          <div className="flex items-center justify-between text-gray-500">
            <span>OCR Signal:</span>
            <span className="text-gray-800">{ocrScore.toFixed(3)}</span>
          </div>
        )}
      </div>

      {contraPenalty > 0 && (
        <div className="flex items-center gap-1.5 p-2 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 text-[11px]">
          <AlertCircle className="w-3.5 h-3.5 text-red-600" />
          <span>Contradiction penalty applied: -{(contraPenalty * 100).toFixed(0)}%</span>
        </div>
      )}
    </div>
  );
};
