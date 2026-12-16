export {
  CJK_FUNCTION_CHARS,
  HYBRID_CJK_LATIN_TERMS,
  getDomainLexiconTrie,
  type TrieNode,
} from './domainLexicon';

export {
  buildDocumentOovContext,
  type DocumentOovContext,
} from './documentTermDiscovery';

export {
  findNextWordEndInDoc,
  findPrevWordStartInDoc,
  findTokenAtColumn,
  findWordBoundsInDoc,
  segmentLine,
  type WordToken,
  type WordTokenKind,
} from './hybridSegmenter';

export {
  createSmartWordSelectionExtension,
  resolveDoubleClickRange,
} from './smartWordSelection';
