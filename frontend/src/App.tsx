import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { FigmaIcon, FigmaIconName } from './components/common/FigmaIcon';
import { CATEGORIES_CONFIG } from './config/categories';
import { apiClient } from './api/client';
import {
  SearchResultItem,
  SystemStatus,
  FolderItem,
  SearchHistoryItem,
  SavedSearchItem,
  IndexingStatus,
  PrivacyStatus,
  StorageAnalytics,
  AuthUser,
} from './api/types';
import { PreviewDrawer } from './components/preview/PreviewDrawer';
import { FolderManager } from './components/indexing/FolderManager';
import { SearchHistoryView } from './components/history/SearchHistoryView';
import { SavedSearchesView } from './components/history/SavedSearchesView';
import { SettingsDialog } from './components/settings/SettingsDialog';
import { PersonsView } from './components/persons/PersonsView';
import { PasswordModal } from './components/common/PasswordModal';
import { CursorTrailOverlay } from './components/common/CursorTrailOverlay';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { LoginPortal } from './components/auth/LoginPortal';
import { PrivacyOnboarding } from './components/security/PrivacyOnboarding';
import { VaultView } from './components/vault/VaultView';
import { CommandPalette, CommandItem } from './components/common/CommandPalette';
import { KeyboardShortcuts } from './components/common/KeyboardShortcuts';
import { QuickDock } from './components/common/QuickDock';
import { Icon3D, IconSquare, greetingNow, type Icon3DName } from './components/common/Icon3D';
import { pickFolder } from './lib/pickers';
import { SceneBackground } from './components/background/SceneBackground';
import {
  ArrowUpDown,
  BarChart3,
  ExternalLink,
  FolderOpen,
  LayoutGrid,
  List,
  Sparkles,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  Lock,
  Mic,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Unlock,
  Users,
  KeyRound,
  LogOut,
  X,
  type LucideIcon,
} from 'lucide-react';

type ViewMode = 'files' | 'gallery' | 'analysis' | 'folders' | 'history' | 'persons' | 'vault';

const isEditableTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName?.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
};

export const App: React.FC = () => {
  // DOM Refs
  const fileInputRef = useRef<HTMLInputElement>(null);

  // App Navigation & UI Views
  const [view, setView] = useState<ViewMode>('files');
  const [compact, setCompact] = useState(false);
  const [selectedFile, setSelectedFile] = useState<SearchResultItem | null>(null);
  const [notice, setNotice] = useState('');
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showAddFolderModal, setShowAddFolderModal] = useState(false);
  const [historyTab, setHistoryTab] = useState<'history' | 'saved'>('history');

  // Local Authentication Portal State
  const [authToken, setAuthToken] = useState<string | null>(() =>
    localStorage.getItem('file_xtractor_auth_token')
  );
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [hasUsers, setHasUsers] = useState(true);
  const [userCount, setUserCount] = useState(0);
  const [securityGateReady, setSecurityGateReady] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // V4 Persons & Privacy State
  const [personsCount, setPersonsCount] = useState(0);
  const [privacyToken, setPrivacyToken] = useState<string | null>(() =>
    sessionStorage.getItem('file_xtractor_privacy_token')
  );
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>({
    is_configured: false,
    is_unlocked: false,
  });
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [passwordModalMode, setPasswordModalMode] = useState<'verify' | 'setup' | 'recover'>('verify');
  const [pendingProtectedAction, setPendingProtectedAction] = useState<(() => void) | null>(null);

  // Voice Search Recording State
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [selectedFormats, setSelectedFormats] = useState<string[]>([]);
  const [smartMode, setSmartMode] = useState(false);
  const [sortOption, setSortOption] = useState<'relevance' | 'az' | 'za' | 'date' | 'size'>('relevance');
  const [isSearching, setIsSearching] = useState(false);
  const [searchElapsedMs, setSearchElapsedMs] = useState(0);

  // Data States
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [recentFiles, setRecentFiles] = useState<SearchResultItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [history, setHistory] = useState<SearchHistoryItem[]>([]);
  const [savedSearches, setSavedSearches] = useState<SavedSearchItem[]>([]);
  const [indexingStatus, setIndexingStatus] = useState<IndexingStatus>({
    is_scanning: false,
    current_folder: '',
    current_file: '',
    current_count: 0,
    total_count: 0,
    failures: 0,
  });

  // Settings
  const [animationEnabled, setAnimationEnabled] = useState(true);
  // The Sarah look has no cursor trail: off unless turned on in Settings.
  const [cursorTrailEnabled, setCursorTrailEnabled] = useState(false);

  // Storage Analytics State
  const [storageAnalytics, setStorageAnalytics] = useState<StorageAnalytics | null>(null);
  const [loadingStorage, setLoadingStorage] = useState(false);

  // Recently Opened Files State
  const [recentlyOpened, setRecentlyOpened] = useState<SearchResultItem[]>(() => {
    try {
      const raw = localStorage.getItem('file_xtractor_recently_opened');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [recentFilterMode, setRecentFilterMode] = useState<'opened' | 'indexed'>('opened');
  const [showSearchDropdown, setShowSearchDropdown] = useState(false);

  // 2. Auto-dismiss Toast
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 2400);
    return () => clearTimeout(timeout);
  }, [notice]);

  // 2.5. Validate local auth session on boot
  useEffect(() => {
    let cancelled = false;
    apiClient
      .getAuthStatus(authToken)
      .then((st) => {
        if (cancelled) return;
        setHasUsers(st.has_users);
        setUserCount(st.user_count);
        if (st.authenticated && st.user) {
          setAuthUser(st.user);
          setSecurityGateReady(false);
        } else {
          setAuthUser(null);
          if (authToken) {
            localStorage.removeItem('file_xtractor_auth_token');
            setAuthToken(null);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAuthUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) setAuthChecked(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuthenticated = (user: AuthUser, token: string) => {
    setAuthUser(user);
    setAuthToken(token);
    setSecurityGateReady(false);
    localStorage.setItem('file_xtractor_auth_token', token);
    setNotice(`Welcome, ${user.display_name || user.username}`);
  };

  const handleLogout = async () => {
    try {
      await apiClient.logout(authToken);
    } catch {}
    setAuthUser(null);
    setAuthToken(null);
    setSecurityGateReady(false);
    localStorage.removeItem('file_xtractor_auth_token');
    sessionStorage.removeItem('file_xtractor_privacy_token');
    setPrivacyToken(null);
    setView('files');
    setSelectedFile(null);
    setCommandPaletteOpen(false);
    setShortcutsOpen(false);
  };

  // 3. Load Initial System & Backend Data
  const refreshSystemData = useCallback(async () => {
    // Fetch instant metadata immediately (takes ~15ms)
    apiClient.getRecentFiles(40).then((r) => setRecentFiles(r || [])).catch(() => {});
    apiClient.getFolders().then((f) => setFolders(f || [])).catch(() => {});
    apiClient.getSearchHistory(40).then((h) => setHistory(h || [])).catch(() => {});
    apiClient.getSavedSearches().then((s) => setSavedSearches(s || [])).catch(() => {});
    apiClient.listPersons(true, privacyToken).then((p) => setPersonsCount(p.length)).catch(() => {});
    apiClient.getPrivacyStatus(privacyToken).then(setPrivacyStatus).catch(() => {});

    // Fetch heavier AI neural engine status concurrently
    apiClient.getStatus().then((st) => {
      setSystemStatus(st);
      if (st.indexing) setIndexingStatus(st.indexing);
    }).catch((err) => {
      console.warn('Backend status warning:', err);
    });
  }, [privacyToken]);

  useEffect(() => {
    refreshSystemData();
    // Poll indexing status periodically
    const interval = setInterval(async () => {
      try {
        const idx = await apiClient.getIndexingStatus();
        setIndexingStatus(idx);
      } catch {}
    }, 3000);
    return () => clearInterval(interval);
  }, [refreshSystemData]);

  // When a scan finishes, reload counts and recent files so new or removed
  // files show up without a manual refresh.
  const wasScanningRef = useRef(false);
  useEffect(() => {
    const scanning = Boolean(indexingStatus?.is_scanning);
    if (wasScanningRef.current && !scanning) refreshSystemData();
    wasScanningRef.current = scanning;
  }, [indexingStatus?.is_scanning, refreshSystemData]);

  // Load storage analytics when in analysis view
  const loadStorageAnalytics = useCallback(async () => {
    setLoadingStorage(true);
    try {
      const data = await apiClient.getStorageAnalytics(privacyToken);
      setStorageAnalytics(data);
    } catch (err) {
      console.error('Failed to load storage analytics:', err);
    } finally {
      setLoadingStorage(false);
    }
  }, [privacyToken]);

  useEffect(() => {
    if (view === 'analysis') {
      loadStorageAnalytics();
    }
  }, [view, loadStorageAnalytics]);

  // Privacy lock and unlock handlers
  const handleLockPrivacy = async () => {
    try {
      await apiClient.lockPrivacy();
    } catch {}
    setPrivacyToken(null);
    sessionStorage.removeItem('file_xtractor_privacy_token');
    setNotice('Privacy locked');
    apiClient.getPrivacyStatus(null).then(setPrivacyStatus).catch(() => {});
    apiClient.getRecentFiles(40).then((r) => setRecentFiles(r || [])).catch(() => {});
    if (hasSearched && searchQuery.trim()) {
      executeSearch(searchQuery, activeCategory, selectedFormats, null);
    }
  };

  const handlePrivacyUnlocked = (token: string) => {
    setPrivacyToken(token);
    sessionStorage.setItem('file_xtractor_privacy_token', token);
    setShowPasswordModal(false);
    setNotice('Protected files unlocked');
    apiClient.getPrivacyStatus(token).then(setPrivacyStatus).catch(() => {});
    apiClient.getRecentFiles(40).then((r) => setRecentFiles(r || [])).catch(() => {});
    apiClient.listPersons(true, token).then((p) => setPersonsCount(p.length)).catch(() => {});
    if (hasSearched && searchQuery.trim()) {
      executeSearch(searchQuery, activeCategory, selectedFormats, token);
    }
    if (pendingProtectedAction) {
      pendingProtectedAction();
      setPendingProtectedAction(null);
    }
  };

  // 4. Keyboard Shortcuts (⌘ N / Ctrl+N for new extraction)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setShowAddFolderModal(true);
      }
      if (e.key === 'Escape') {
        if (selectedFile) setSelectedFile(null);
        if (showSettingsModal) setShowSettingsModal(false);
        if (showAddFolderModal) setShowAddFolderModal(false);
        if (showPasswordModal) setShowPasswordModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedFile, showSettingsModal, showAddFolderModal, showPasswordModal]);

  // 4.5. Command palette & shortcut sheet shortcuts
  useEffect(() => {
    if (!authUser || !securityGateReady) return;

    const handleShortcutKeys = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        if (privacyToken) {
          handleLockPrivacy();
        } else {
          setPasswordModalMode(privacyStatus.is_configured ? 'verify' : 'setup');
          setShowPasswordModal(true);
        }
        return;
      }

      if (e.key === '?' && !isEditableTarget(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (e.key === 'Escape') {
        if (commandPaletteOpen) setCommandPaletteOpen(false);
        if (shortcutsOpen) setShortcutsOpen(false);
      }
    };

    window.addEventListener('keydown', handleShortcutKeys);
    return () => window.removeEventListener('keydown', handleShortcutKeys);
  }, [
    authUser,
    securityGateReady,
    privacyToken,
    privacyStatus.is_configured,
    commandPaletteOpen,
    shortcutsOpen,
    handleLockPrivacy,
  ]);

  // 5. Execute Backend Search
  const executeSearch = useCallback(
    async (
      queryText: string,
      category = activeCategory,
      formats = selectedFormats,
      token = privacyToken
    ) => {
      const trimmed = queryText.trim();
      if (!trimmed) {
        setHasSearched(false);
        setSearchResults([]);
        return;
      }

      setIsSearching(true);
      const startTime = performance.now();
      try {
        const resp = await apiClient.search({
          query: trimmed,
          category: category === 'ALL' ? undefined : category,
          formats: formats.length > 0 ? formats : undefined,
          limit: 60,
          save_history: true,
          privacy_token: token || undefined,
        });

        setSearchResults(resp.results || []);
        setHasSearched(true);
        setSearchElapsedMs(Math.round(performance.now() - startTime));

        // Refresh search history in background
        apiClient.getSearchHistory(30).then(setHistory).catch(() => {});
      } catch (err) {
        console.error('Search failed:', err);
        setNotice('Search error. Verify backend status.');
      } finally {
        setIsSearching(false);
      }
    },
    [activeCategory, selectedFormats, privacyToken]
  );

  // Voice Search Handler via Sarvam Saaras
  const handleToggleVoiceSearch = async () => {
    if (isRecording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
    } else {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setNotice('Microphone not supported on this device');
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioChunksRef.current = [];
        const mimeType = MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/ogg')
          ? 'audio/ogg'
          : '';
        const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          const audioBlob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          if (audioBlob.size < 100) {
            setNotice('Audio recording too short');
            return;
          }
          setNotice('Transcribing speech with Sarvam Saaras...');
          setIsSearching(true);
          try {
            const result = await apiClient.voiceSearch(audioBlob, privacyToken);
            if (result.transcript && result.transcript.trim()) {
              const query = result.transcript.trim();
              setSearchQuery(query);
              setNotice(`Recognized: "${query}" (${result.language || 'auto'})`);
              if (view !== 'files' && view !== 'gallery') {
                setView('files');
              }
              executeSearch(query);
            } else {
              setNotice('No speech recognized in audio');
            }
          } catch (err: any) {
            console.error('Voice search failed:', err);
            setNotice(err.message || 'Voice search failed');
          } finally {
            setIsSearching(false);
          }
        };

        recorder.start();
        setIsRecording(true);
        setNotice('Listening... Click mic again to finish');
      } catch (err) {
        console.error('Microphone access error:', err);
        setNotice('Microphone access denied or unavailable');
      }
    }
  };

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (view !== 'files' && view !== 'gallery') {
      setView('files');
    }
    executeSearch(searchQuery);
  };

  const handleClearSearch = () => {
    setSearchQuery('');
    setHasSearched(false);
    setSearchResults([]);
  };

  // 6. Category & Format Filter Handlers
  const handleSelectCategory = (catId: string) => {
    setActiveCategory(catId);
    setSelectedFormats([]);
    if (hasSearched && searchQuery.trim()) {
      executeSearch(searchQuery, catId, []);
    }
  };

  const toggleFormat = (fmt: string) => {
    const nextFormats = selectedFormats.includes(fmt)
      ? selectedFormats.filter((f) => f !== fmt)
      : [...selectedFormats, fmt];
    setSelectedFormats(nextFormats);
    if (hasSearched && searchQuery.trim()) {
      executeSearch(searchQuery, activeCategory, nextFormats);
    }
  };

  // 7. Determine active file list based on view & search
  const visibleFiles = useMemo(() => {
    let list: SearchResultItem[];
    if (hasSearched) {
      list = [...searchResults];
    } else if (recentFilterMode === 'opened' && recentlyOpened.length > 0) {
      list = [...recentlyOpened];
    } else {
      list = [...recentFiles];
    }

    // Filter by Gallery view (images only)
    if (view === 'gallery') {
      list = list.filter((f) => {
        const ext = (f.extension || '').toLowerCase();
        return (
          f.category === 'IMAGE' ||
          ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.svg'].includes(ext)
        );
      });
    }

    // Filter by Category if not in search or not ALL
    if (!hasSearched && activeCategory !== 'ALL') {
      list = list.filter((f) => f.category?.toUpperCase() === activeCategory.toUpperCase());
    }

    // Filter by Formats
    if (selectedFormats.length > 0) {
      list = list.filter((f) => {
        const ext = (f.extension || '').toLowerCase().replace('.', '');
        return selectedFormats.map((sf) => sf.toLowerCase()).includes(ext);
      });
    }

    // Sort files
    list.sort((a, b) => {
      if (sortOption === 'az') return a.filename.localeCompare(b.filename);
      if (sortOption === 'za') return b.filename.localeCompare(a.filename);
      if (sortOption === 'size') return (b.size_bytes || 0) - (a.size_bytes || 0);
      if (sortOption === 'date') {
        const da = new Date(a.modified_at || a.created_at || 0).getTime();
        const db = new Date(b.modified_at || b.created_at || 0).getTime();
        return db - da;
      }
      // default: relevance if searching, else date
      if (hasSearched) return (b.relevance_score || 0) - (a.relevance_score || 0);
      return a.filename.localeCompare(b.filename);
    });

    return list;
  }, [hasSearched, searchResults, recentFiles, recentlyOpened, recentFilterMode, view, activeCategory, selectedFormats, sortOption]);

  // Helpers
  const formatBytes = (bytes?: number) => {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + (sizes[i] || 'B');
  };

  const formatRelativeTime = (val?: string | number) => {
    if (!val) return 'Recently';
    try {
      const d = new Date(val);
      if (isNaN(d.getTime())) return 'Recently';
      const diffMs = Date.now() - d.getTime();
      const diffMin = Math.round(diffMs / 60000);
      if (diffMin < 1) return 'Just now';
      if (diffMin < 60) return `${diffMin}m ago`;
      const diffHours = Math.round(diffMin / 60);
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.round(diffHours / 24);
      if (diffDays === 1) return 'Yesterday';
      if (diffDays < 7) return `${diffDays}d ago`;
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch {
      return 'Recently';
    }
  };

  const getFileKind = (file: SearchResultItem): 'image' | 'document' | 'archive' | 'video' | 'audio' | 'code' => {
    const ext = (file.extension || '').toLowerCase();
    const cat = (file.category || '').toUpperCase();
    if (cat === 'IMAGE' || ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.svg'].includes(ext)) {
      return 'image';
    }
    if (cat === 'ARCHIVE' || ['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext)) {
      return 'archive';
    }
    if (cat === 'VIDEO' || ['.mp4', '.mkv', '.avi', '.mov', '.webm'].includes(ext)) {
      return 'video';
    }
    if (cat === 'AUDIO' || ['.mp3', '.wav', '.flac', '.m4a', '.aac'].includes(ext)) {
      return 'audio';
    }
    if (cat === 'CODE' || ['.py', '.js', '.ts', '.tsx', '.jsx', '.html', '.css', '.json', '.sql'].includes(ext)) {
      return 'code';
    }
    return 'document';
  };

  // The 3D icon on a file's dark tile when there is no picture to show.
  const FILE_ICON_3D: Record<ReturnType<typeof getFileKind>, Icon3DName> = {
    image: 'sun-black',
    document: 'file-text-white',
    archive: 'notebook-white',
    video: 'play-white',
    audio: 'play-white',
    code: 'tools-white',
  };

  const getFileFigmaIcon = (file: SearchResultItem): FigmaIconName => {
    const kind = getFileKind(file);
    if (kind === 'image') return 'image';
    if (kind === 'archive') return 'folder';
    if (kind === 'video') return 'video';
    if (kind === 'audio') return 'music';
    if (kind === 'code') return 'code';
    return 'file';
  };

  const handleOpenFile = (path: string, reveal = false, fileObj?: SearchResultItem) => {
    const targetFile = fileObj || visibleFiles.find((f) => f.path === path) || recentFiles.find((f) => f.path === path);
    if (targetFile) {
      setRecentlyOpened((prev) => {
        const filtered = prev.filter((f) => f.path !== targetFile.path && f.file_id !== targetFile.file_id);
        const updated = [targetFile, ...filtered].slice(0, 30);
        try {
          localStorage.setItem('file_xtractor_recently_opened', JSON.stringify(updated));
        } catch {}
        return updated;
      });
    }

    if (fileObj?.is_locked && !privacyToken) {
      setPendingProtectedAction(() => () => {
        apiClient
          .openFile(path, reveal, sessionStorage.getItem('file_xtractor_privacy_token'))
          .then(() => setNotice(reveal ? 'Revealed in file manager' : 'Opened file'))
          .catch((err: any) => setNotice(err.message || 'Could not open file'));
      });
      setPasswordModalMode(privacyStatus.is_configured ? 'verify' : 'setup');
      setShowPasswordModal(true);
      return;
    }

    apiClient
      .openFile(path, reveal, privacyToken)
      .then(() => setNotice(reveal ? 'Revealed in file manager' : 'Opened file'))
      .catch((err: any) => {
        if (err.message && (err.message.includes('password') || err.message.includes('Protected'))) {
          setPendingProtectedAction(() => () => {
            apiClient
              .openFile(path, reveal, sessionStorage.getItem('file_xtractor_privacy_token'))
              .then(() => setNotice(reveal ? 'Revealed in file manager' : 'Opened file'))
              .catch(() => setNotice('Could not open file'));
          });
          setPasswordModalMode(privacyStatus.is_configured ? 'verify' : 'setup');
          setShowPasswordModal(true);
        } else {
          setNotice('Could not open file directly');
        }
      });
  };

  // Add folder handler
  const handleAddFolder = async (path: string) => {
    try {
      await apiClient.addFolder(path);
      setNotice('Folder added to index library');
      setShowAddFolderModal(false);
      refreshSystemData();
    } catch (err) {
      setNotice('Failed to add folder');
    }
  };

  // Command palette search handler
  const handleCommandSearch = (queryText: string) => {
    const trimmed = queryText.trim();
    if (!trimmed) return;
    setSearchQuery(trimmed);
    if (view !== 'files') setView('files');
    executeSearch(trimmed, activeCategory, selectedFormats, privacyToken);
  };

  // Command palette items (navigation, actions, vault, privacy)
  const commandItems: CommandItem[] = [
    {
      id: 'nav-files',
      label: 'Go to My Files',
      category: 'Navigate',
      keywords: 'home library all files',
      icon: <FigmaIcon name="folder" size={15} />,
      run: () => {
        setView('files');
        handleClearSearch();
      },
    },
    {
      id: 'nav-gallery',
      label: 'Go to Gallery',
      category: 'Navigate',
      keywords: 'images photos pictures',
      icon: <FigmaIcon name="gallery" size={15} />,
      run: () => {
        setView('gallery');
        handleClearSearch();
      },
    },
    {
      id: 'nav-persons',
      label: 'Go to People',
      category: 'Navigate',
      keywords: 'persons faces identities',
      icon: <FigmaIcon name="person" size={15} />,
      run: () => setView('persons'),
    },
    {
      id: 'nav-vault',
      label: 'Go to Secure Vault',
      category: 'Navigate',
      keywords: 'encrypt decrypt share keys vault',
      icon: <FigmaIcon name="key" size={15} />,
      run: () => setView('vault'),
    },
    {
      id: 'nav-analysis',
      label: 'Go to Storage',
      category: 'Navigate',
      keywords: 'storage analytics capacity dashboard',
      icon: <FigmaIcon name="analysis" size={15} />,
      run: () => setView('analysis'),
    },
    {
      id: 'nav-folders',
      label: 'Go to Folders',
      category: 'Navigate',
      keywords: 'indexing libraries scan',
      icon: <FigmaIcon name="archive" size={15} />,
      run: () => setView('folders'),
    },
    {
      id: 'nav-history',
      label: 'Go to History',
      category: 'Navigate',
      keywords: 'searches saved recent',
      icon: <FigmaIcon name="clock" size={15} />,
      run: () => setView('history'),
    },
    {
      id: 'action-add-folder',
      label: 'Add a folder to index',
      category: 'Actions',
      keywords: 'index watch library folder',
      icon: <FigmaIcon name="plus" size={15} />,
      run: () => setShowAddFolderModal(true),
    },
    {
      id: 'action-privacy',
      label: privacyToken ? 'Lock protected files' : 'Unlock protected files',
      category: 'Actions',
      keywords: 'lock unlock protected privacy secure',
      icon: <FigmaIcon name={privacyToken ? 'unlock' : 'lock'} size={15} />,
      run: () => {
        if (privacyToken) {
          handleLockPrivacy();
        } else {
          setPasswordModalMode(privacyStatus.is_configured ? 'verify' : 'setup');
          setShowPasswordModal(true);
        }
      },
    },
    {
      id: 'action-settings',
      label: 'Open Settings',
      category: 'Actions',
      keywords: 'preferences theme animation',
      icon: <FigmaIcon name="settings" size={15} />,
      run: () => setShowSettingsModal(true),
    },
    {
      id: 'action-logout',
      label: 'Sign out',
      category: 'Account',
      keywords: 'logout lock session account',
      icon: <FigmaIcon name="logout" size={15} />,
      run: () => handleLogout(),
    },
  ];

  // Total counts
  const totalFilesCount = systemStatus?.total_files || recentFiles.length;
  const imageCount =
    systemStatus?.category_counts?.IMAGE ||
    recentFiles.filter((f) => getFileKind(f) === 'image').length;

  const greeting = greetingNow();
  const VIEW_TITLES: Record<ViewMode, { title: string; line: string; icon: Icon3DName }> = {
    files: { title: 'My Files', line: '', icon: 'file-text-white' },
    gallery: { title: 'Gallery', line: 'Every picture in your indexed folders.', icon: 'sun-black' },
    persons: { title: 'People', line: 'Faces found in your photos, grouped by person.', icon: 'boy-white' },
    analysis: { title: 'Storage', line: 'What is taking up space, and where.', icon: 'target-black' },
    folders: { title: 'Folders', line: 'The folders i-file watches and indexes.', icon: 'notebook-white' },
    history: { title: 'History', line: 'Your past and saved searches.', icon: 'clock-white' },
    vault: { title: 'Secure Vault', line: 'Encrypt files locally and share them with a one-time key.', icon: 'target-black' },
  };
  const NAV: { id: ViewMode; label: string; icon: LucideIcon; count?: number; clear?: boolean }[] = [
    { id: 'files', label: 'My Files', icon: LayoutDashboard, count: totalFilesCount, clear: true },
    { id: 'gallery', label: 'Gallery', icon: ImageIcon, count: imageCount, clear: true },
    { id: 'persons', label: 'People', icon: Users, count: personsCount },
    { id: 'vault', label: 'Secure Vault', icon: KeyRound },
    { id: 'analysis', label: 'Storage', icon: BarChart3 },
    { id: 'folders', label: 'Folders', icon: FolderOpen, count: folders.length },
    { id: 'history', label: 'History', icon: History, count: history.length },
  ];
  const head = VIEW_TITLES[view];
  const headLine =
    view === 'files'
      ? `${greeting.hello} | ${new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`
      : head.line;

  if (!authChecked) {
    return (
      <ErrorBoundary>
        <div className="auth-shell">
          <div className="noise" />
          <div style={{ position: 'relative', zIndex: 5, color: 'rgba(255,255,255,0.6)', fontSize: 13 }}>
            Verifying local session...
          </div>
        </div>
      </ErrorBoundary>
    );
  }

  if (!authUser) {
    return (
      <ErrorBoundary>
        <LoginPortal
          hasUsers={hasUsers}
          userCount={userCount}
          onAuthenticated={handleAuthenticated}
        />
      </ErrorBoundary>
    );
  }

  if (!securityGateReady) {
    return (
      <ErrorBoundary>
        <PrivacyOnboarding
          user={authUser}
          token={authToken}
          onComplete={() => setSecurityGateReady(true)}
        />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <main className="app-shell select-none">
        {/* The slowly turning 3D files behind the page. */}
        <SceneBackground sparse animate={animationEnabled} />

        {/* 1. The dark menu */}
        <aside className="app-sidebar">
          <div className="app-brand">
            <span className="brand-icon">
              <FigmaIcon name="logo" size={22} />
            </span>
            <span className="brand-name">i-file</span>
          </div>
          <p className="sidebar-caption">Private file search</p>

          <button
            className="new-file"
            type="button"
            onClick={() => setShowAddFolderModal(true)}
            title="Add folder to index (Ctrl+N)"
          >
            <Plus className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
            <span>Add a folder</span>
            <kbd>Ctrl N</kbd>
          </button>

          <div className="sidebar-scroll scroll-dark">
            <nav className="primary-nav" aria-label="Main">
              {NAV.map((item) => {
                const Line = item.icon;
                return (
                  <button
                    key={item.id}
                    className={view === item.id ? 'active' : ''}
                    aria-current={view === item.id ? 'page' : undefined}
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      if (item.clear) handleClearSearch();
                    }}
                  >
                    <span className="nav-icon">
                      <Line className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
                    </span>
                    <span>{item.label}</span>
                    {item.count !== undefined && <small>{item.count}</small>}
                  </button>
                );
              })}
            </nav>

            {/* Recently added files */}
            <div className="recent-files">
              <div className="sidebar-heading">
                <span>Recently added</span>
                <button type="button" aria-label="Refresh" onClick={refreshSystemData} title="Refresh recently added">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
              {recentFiles.slice(0, 5).map((file) => (
                <button type="button" key={file.file_id} onClick={() => setSelectedFile(file)} title={file.filename}>
                  <span className="nav-icon">
                    <FigmaIcon name={getFileFigmaIcon(file)} size={16} />
                  </span>
                  <span>{file.filename}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Privacy, settings and indexing */}
          <div className="sidebar-footer">
            {privacyStatus.is_configured && (
              <button
                type="button"
                onClick={() => {
                  if (privacyToken) {
                    handleLockPrivacy();
                  } else {
                    setPasswordModalMode('verify');
                    setShowPasswordModal(true);
                  }
                }}
                className={`privacy-box ${privacyToken ? 'unlocked' : 'locked'}`}
                title={privacyToken ? 'Click to lock protected files' : 'Click to unlock protected files'}
              >
                <span className="nav-icon">
                  {privacyToken ? <Unlock className="h-[18px] w-[18px]" aria-hidden /> : <Lock className="h-[18px] w-[18px]" aria-hidden />}
                </span>
                <span>{privacyToken ? 'Unlocked' : 'Protected files'}</span>
                <span className="tag">{privacyToken ? 'Lock' : 'Unlock'}</span>
              </button>
            )}

            <button type="button" className="nav-like" onClick={() => setShowSettingsModal(true)}>
              <span className="nav-icon">
                <Settings className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
              </span>
              <span>Settings</span>
            </button>

            <button
              type="button"
              className="nav-like"
              onClick={handleLogout}
              title={`Sign out ${authUser.display_name || authUser.username}`}
            >
              <span className="nav-icon">
                <LogOut className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
              </span>
              <span>Sign out</span>
            </button>

            <div className="storage-copy">
              <span>{indexingStatus.is_scanning ? 'Scanning files…' : `${totalFilesCount.toLocaleString()} files indexed`}</span>
              <span>{indexingStatus.is_scanning && indexingStatus.total_count ? `${Math.round((indexingStatus.current_count / indexingStatus.total_count) * 100)}%` : '100%'}</span>
            </div>
            <div className="storage-bar">
              <i
                style={{
                  width: indexingStatus.is_scanning
                    ? `${indexingStatus.total_count ? Math.max(4, (indexingStatus.current_count / indexingStatus.total_count) * 100) : 40}%`
                    : '100%',
                }}
              />
            </div>
          </div>
        </aside>

        {/* 2. The page */}
        <section className="workspace">
          {/* The page title: a dark square with a 3D icon, the title, one line under it. */}
          <header className="page-head">
            <IconSquare name={view === 'files' ? greeting.icon : head.icon} />
            <div>
              <h1>{head.title}</h1>
              {headLine && <p>{headLine}</p>}
            </div>
          </header>

          {(view === 'files' || view === 'gallery') && (
            <div className="rise-in">
              {/* Figures */}
              {view === 'files' && !hasSearched && (
                <div className="stat-grid">
                  <button type="button" className="stat-tile" onClick={() => setView('files')}>
                    <span>Files indexed</span>
                    <strong className={totalFilesCount ? '' : 'zero'}>{totalFilesCount.toLocaleString()}</strong>
                  </button>
                  <button type="button" className="stat-tile" onClick={() => { setView('gallery'); handleClearSearch(); }}>
                    <span>Pictures</span>
                    <strong className={imageCount ? '' : 'zero'}>{imageCount.toLocaleString()}</strong>
                  </button>
                  <button type="button" className="stat-tile" onClick={() => setView('persons')}>
                    <span>People</span>
                    <strong className={personsCount ? '' : 'zero'}>{personsCount.toLocaleString()}</strong>
                  </button>
                  <button type="button" className="stat-tile" onClick={() => setView('folders')}>
                    <span>Folders watched</span>
                    <strong className={folders.length ? '' : 'zero'}>{folders.length}</strong>
                  </button>
                </div>
              )}

              {/* The search box */}
              <div className="hero-search relative" role="search">
                <form onSubmit={handleSearchSubmit} className="search-field">
                  <Search className="h-5 w-5" aria-hidden />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      if (!e.target.value) handleClearSearch();
                    }}
                    onFocus={() => setShowSearchDropdown(true)}
                    onBlur={() => setTimeout(() => setShowSearchDropdown(false), 250)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        setShowSearchDropdown(false);
                        handleSearchSubmit();
                      }
                      if (e.key === 'Escape') {
                        setShowSearchDropdown(false);
                      }
                    }}
                    placeholder="Search files, text, people, dates…"
                    aria-label="Search files, text, people, dates"
                    autoFocus
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      aria-label="Clear search"
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleToggleVoiceSearch}
                    className={`flex h-9 w-9 items-center justify-center rounded-md transition-colors ${
                      isRecording ? 'bg-red-500 text-white animate-pulse' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                    }`}
                    title={isRecording ? 'Listening… click to finish' : 'Voice search'}
                    aria-label={isRecording ? 'Stop voice search' : 'Voice search'}
                  >
                    <Mic className="h-[18px] w-[18px]" aria-hidden />
                  </button>
                </form>

                {/* Recent searches drop-down */}
                {showSearchDropdown && history.filter((h) => (h.query || (h as any).query_text)?.trim()).length > 0 && !searchQuery && (
                  <div className="absolute left-0 right-0 top-[60px] z-50 animate-fadeIn rounded-md border border-gray-200 bg-white p-1 shadow-[0_10px_30px_-10px_rgb(24_25_26/0.25),0_2px_6px_-2px_rgb(24_25_26/0.08)]">
                    <div className="mb-1 flex items-center justify-between px-3 pb-1.5 pt-2 text-[13px] font-semibold text-gray-500">
                      <span>Recent searches</span>
                      <button
                        type="button"
                        onMouseDown={async (e) => {
                          e.preventDefault();
                          await apiClient.clearSearchHistory();
                          setHistory([]);
                          setShowSearchDropdown(false);
                        }}
                        className="text-[13px] font-medium text-gray-500 transition-colors hover:text-red-600"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="max-h-60 overflow-y-auto">
                      {history
                        .filter((item) => (item.query || (item as any).query_text)?.trim())
                        .slice(0, 6)
                        .map((item, idx) => {
                          const qText = (item.query || (item as any).query_text || '').trim();
                          return (
                            <div
                              key={idx}
                              onMouseDown={(e) => {
                                e.preventDefault();
                                if (!qText) return;
                                setSearchQuery(qText);
                                setShowSearchDropdown(false);
                                executeSearch(qText);
                              }}
                              className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-[15px] text-gray-800 transition-colors hover:bg-gray-50"
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <Search className="h-4 w-4 shrink-0 text-gray-400" aria-hidden />
                                <span className="truncate">{qText}</span>
                              </span>
                              <span className="shrink-0 text-xs tabular-nums text-gray-500">{item.result_count ?? 0} results</span>
                            </div>
                          );
                        })}
                    </div>
                  </div>
                )}

                <div className="search-controls">
                  <div>
                    <button
                      className={`chip ${!smartMode ? 'active' : ''}`}
                      type="button"
                      onClick={() => {
                        setSmartMode(false);
                        setNotice('Standard search on');
                      }}
                    >
                      Search
                    </button>
                    <button
                      className={`chip ${smartMode ? 'active' : ''}`}
                      type="button"
                      onClick={() => {
                        setSmartMode(true);
                        setNotice('Smart search on: pictures and meaning');
                      }}
                    >
                      <Sparkles className="h-4 w-4" aria-hidden />
                      Smart
                    </button>
                  </div>

                  <div>
                    <span className="scope">
                      {view === 'gallery' ? 'Pictures only' : activeCategory === 'ALL' ? 'All files' : activeCategory}
                    </span>
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() => {
                        setSortOption((prev) => (prev === 'az' ? 'za' : 'az'));
                        setNotice(`Sorting ${sortOption === 'az' ? 'Z–A' : 'A–Z'}`);
                      }}
                      aria-label="Toggle sort order"
                      title="Toggle sort order"
                    >
                      <ArrowUpDown className="h-4 w-4" aria-hidden />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() => setShowAddFolderModal(true)}
                      aria-label="Add folder"
                      title="Add folder to library"
                    >
                      <Plus className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </div>
              </div>

              {/* Categories */}
              <div className="category-bar">
                {CATEGORIES_CONFIG.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={activeCategory === cat.id}
                    className={`chip ${activeCategory === cat.id ? 'active' : ''}`}
                    onClick={() => handleSelectCategory(cat.id)}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* File types of the chosen category */}
              {CATEGORIES_CONFIG.find((c) => c.id === activeCategory)?.formats && (
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="mr-1 text-[13px] font-semibold text-gray-500">File types</span>
                  {CATEGORIES_CONFIG.find((c) => c.id === activeCategory)?.formats?.map((fmt) => {
                    const isSelected = selectedFormats.includes(fmt.ext);
                    return (
                      <button
                        key={fmt.ext}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => toggleFormat(fmt.ext)}
                        className={`rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors ${
                          isSelected ? 'border-brand-950 bg-brand-950 text-white' : 'border-gray-200 bg-white text-gray-800 hover:border-gray-400'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    );
                  })}
                  {selectedFormats.length > 0 && (
                    <button type="button" onClick={() => setSelectedFormats([])} className="btn btn-ghost h-8 px-2.5 text-[13px]">
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. Panel Views */}
          {/* Analysis View */}
          {/* Analysis View -> Storage Analytics Dashboard */}
          {view === 'analysis' && (
            <section className="analytics-panel space-y-6">
              <div className="analytics-head">
                <div>
                  <span className="eyebrow">Space used</span>
                  <h2>{storageAnalytics ? formatBytes(storageAnalytics.total_bytes) : 'Calculating…'}</h2>
                </div>
                <button type="button" onClick={loadStorageAnalytics} className="btn btn-secondary">
                  <RefreshCw className="h-4 w-4" aria-hidden />
                  Refresh
                </button>
              </div>

              {loadingStorage && !storageAnalytics ? (
                <div className="py-20 text-center text-gray-500 text-sm">
                  Calculating disk and storage metrics across indexed libraries...
                </div>
              ) : storageAnalytics ? (
                <div className="space-y-6">
                  {/* Top 4 Metrics Cards */}
                  <div className="metrics">
                    <div>
                      <span>Total space used</span>
                      <strong>{formatBytes(storageAnalytics.total_bytes)}</strong>
                      <small>{storageAnalytics.total_files.toLocaleString()} files indexed</small>
                    </div>
                    <div>
                      <span>Protected files</span>
                      <strong className="text-amber-700">{storageAnalytics.protected_files} Files</strong>
                      <small>{formatBytes(storageAnalytics.protected_bytes)} privacy locked</small>
                    </div>
                    <div>
                      <span>Monitored libraries</span>
                      <strong>{storageAnalytics.folders.length} Folders</strong>
                      <small>Background watcher active</small>
                    </div>
                    <div>
                      <span>Duplicate waste</span>
                      <strong className="text-green-700">{formatBytes(storageAnalytics.duplicate_bytes)}</strong>
                      <small>{storageAnalytics.duplicate_files} duplicate files</small>
                    </div>
                  </div>

                  {/* Storage by Category Multi-Segment Progress Bar */}
                  <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-gray-900 uppercase tracking-wider text-[11px]">
                        Storage by Category Breakdown
                      </span>
                      <span className="text-gray-500">
                        {storageAnalytics.categories.length} active categories
                      </span>
                    </div>

                    {/* Proportional Segment Bar */}
                    <div className="h-3 w-full rounded-full bg-gray-900/[0.05] overflow-hidden flex">
                      {storageAnalytics.categories.map((cat) => {
                        const pct = storageAnalytics.total_bytes > 0
                          ? (cat.bytes / storageAnalytics.total_bytes) * 100
                          : 0;
                        if (pct < 0.2) return null;
                        return (
                          <div
                            key={cat.name}
                            style={{ width: `${pct}%`, backgroundColor: cat.color }}
                            className="h-full transition-all duration-300"
                            title={`${cat.name}: ${formatBytes(cat.bytes)} (${pct.toFixed(1)}%)`}
                          />
                        );
                      })}
                    </div>

                    {/* Category Cards Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-2.5 pt-2">
                      {storageAnalytics.categories.map((cat) => {
                        const pct = storageAnalytics.total_bytes > 0
                          ? ((cat.bytes / storageAnalytics.total_bytes) * 100).toFixed(1)
                          : '0';
                        return (
                          <div
                            key={cat.name}
                            className="p-3 rounded-xl bg-gray-900/[0.02] border border-gray-200 space-y-1 hover:bg-gray-900/[0.05] transition-colors"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: cat.color }}
                              />
                              <span className="text-xs font-semibold text-gray-800 truncate">{cat.name}</span>
                            </div>
                            <div className="text-sm font-bold text-gray-900">{formatBytes(cat.bytes)}</div>
                            <div className="text-xs text-gray-500">
                              {cat.count} files · {pct}%
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Monitored Folders Capacity Breakdown */}
                  <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-3">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-semibold text-gray-900 uppercase tracking-wider text-[11px]">
                        Indexed Library Distribution
                      </span>
                      <button
                        type="button"
                        onClick={() => setView('folders')}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Manage Folders →
                      </button>
                    </div>

                    <div className="divide-y divide-gray-100">
                      {storageAnalytics.folders.map((fo) => {
                        const pct = storageAnalytics.total_bytes > 0
                          ? ((fo.bytes / storageAnalytics.total_bytes) * 100).toFixed(1)
                          : '0';
                        return (
                          <div key={fo.path} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-gray-900 truncate">{fo.name}</div>
                              <div className="text-xs text-gray-500 truncate font-mono">{fo.path}</div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-bold text-gray-900">{formatBytes(fo.bytes)}</div>
                              <div className="text-xs text-gray-500">
                                {fo.count} files · {pct}% of storage
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Top 15 Largest Files on Disk */}
                  <div className="p-5 rounded-2xl bg-white border border-gray-200 space-y-3">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-semibold text-gray-900 uppercase tracking-wider text-[11px]">
                        Top Largest Files on Disk
                      </span>
                      <span className="text-xs text-gray-500">Fast space optimization</span>
                    </div>

                    <div className="divide-y divide-gray-100">
                      {storageAnalytics.largest_files.map((file, idx) => (
                        <div
                          key={file.id}
                          className="py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-gray-900/[0.02] px-2 rounded-lg transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <span className="text-[11px] font-mono text-gray-400 w-5 text-right">{idx + 1}</span>
                            <FigmaIcon name="file" size={16} />
                            <div className="min-w-0 flex-1 truncate">
                              <div className="font-medium text-gray-900 truncate flex items-center gap-2">
                                <span className="truncate">{file.filename}</span>
                                {file.is_protected && (
                                  <span className="text-xs uppercase px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 border border-amber-500/20">
                                    Protected
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-gray-500 truncate font-mono">{file.path}</div>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-bold font-mono text-gray-900 text-xs">
                              {formatBytes(file.size_bytes)}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleOpenFile(file.path, false)}
                                className="px-2.5 py-1 rounded-lg bg-gray-900/[0.06] hover:bg-gray-900/[0.1] text-gray-700 hover:text-gray-900 text-[11px] font-medium transition-colors"
                                title="Open file"
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenFile(file.path, true)}
                                className="px-2.5 py-1 rounded-lg bg-gray-900/[0.04] hover:bg-gray-900/[0.08] text-gray-500 hover:text-gray-900 text-[11px] transition-colors"
                                title="Reveal in File Explorer"
                              >
                                Reveal
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Quick Indexing Actions */}
                  <div className="mt-6 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (folders.length > 0) {
                          apiClient
                            .scanAllFolders()
                            .then((r) => setNotice(`Scanning ${r.folders} folder${r.folders === 1 ? '' : 's'}...`))
                            .catch(() => setNotice('Could not start the scan'));
                        } else {
                          setShowAddFolderModal(true);
                        }
                      }}
                      className="btn btn-primary"
                    >
                      Scan library now
                    </button>
                    <button
                      type="button"
                      onClick={() => setView('folders')}
                      className="btn btn-secondary"
                    >
                      Manage Folders
                    </button>
                  </div>
                </div>
              ) : null}
            </section>
          )}

          {/* Folders Management View */}
          {view === 'folders' && (
            <section className="library-panel">
              <FolderManager
                folders={folders}
                indexingStatus={indexingStatus}
                onAddFolder={handleAddFolder}
                onRemoveFolder={async (p) => {
                  try {
                    const r = await apiClient.removeFolder(p);
                    const n = (r as { files_removed?: number }).files_removed ?? 0;
                    setNotice(`Folder removed (${n} file${n === 1 ? '' : 's'} taken out of the index)`);
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : 'Could not remove folder');
                  }
                  refreshSystemData();
                }}
                onRescanFolder={async (p) => {
                  try {
                    await apiClient.triggerRescan(p);
                    setNotice('Folder scan started');
                  } catch {
                    setNotice('Could not start the scan');
                  }
                }}
              />
            </section>
          )}

          {/* Persons Management View */}
          {view === 'persons' && (
            <section className="library-panel">
              <PersonsView
                privacyToken={privacyToken}
                onSearchPerson={(personName) => {
                  setSearchQuery(personName);
                  setView('files');
                  executeSearch(personName);
                }}
                onOpenFile={(p) => handleOpenFile(p, false)}
              />
            </section>
          )}

          {/* Secure Vault View */}
          {view === 'vault' && (
            <VaultView token={authToken} user={authUser} onNotice={setNotice} />
          )}

          {/* History & Saved Searches View */}
          {view === 'history' && (
            <section className="library-panel">
              <div className="mb-4 flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={historyTab === 'history'}
                  onClick={() => setHistoryTab('history')}
                  className={`chip ${historyTab === 'history' ? 'active' : ''}`}
                >
                  Search history ({history.length})
                </button>
                <button
                  type="button"
                  aria-pressed={historyTab === 'saved'}
                  onClick={() => setHistoryTab('saved')}
                  className={`chip ${historyTab === 'saved' ? 'active' : ''}`}
                >
                  Saved searches ({savedSearches.length})
                </button>
              </div>

              {historyTab === 'history' ? (
                <SearchHistoryView
                  history={history}
                  onSelectQuery={(q) => {
                    setSearchQuery(q);
                    setView('files');
                    executeSearch(q);
                  }}
                  onClearHistory={async () => {
                    await apiClient.clearSearchHistory();
                    setHistory([]);
                    setNotice('Search history cleared');
                  }}
                />
              ) : (
                <SavedSearchesView
                  savedSearches={savedSearches}
                  onSelectQuery={(q) => {
                    setSearchQuery(q);
                    setView('files');
                    executeSearch(q);
                  }}
                  onDeleteSavedSearch={async (id) => {
                    await apiClient.deleteSavedSearch(id);
                    setSavedSearches((prev) => prev.filter((s) => s.id !== id));
                    setNotice('Saved search deleted');
                  }}
                />
              )}
            </section>
          )}

          {/* Files / Gallery Library Grid Panel */}
          {(view === 'files' || view === 'gallery') && (
            <section className="library-panel">
              {/* Library Toolbar */}
              <div className="library-toolbar">
                <div className="result-count">
                  <strong>
                    {hasSearched
                      ? `Search results for "${searchQuery}"`
                      : view === 'gallery'
                      ? 'Image library'
                      : 'Recent files'}
                  </strong>
                  <span>
                    {visibleFiles.length} items
                    {hasSearched && searchElapsedMs > 0 ? ` · ${searchElapsedMs}ms` : ''}
                  </span>
                </div>

                <div className="filter-pills">
                  <button
                    className={recentFilterMode === 'opened' && !hasSearched ? 'active' : ''}
                    type="button"
                    onClick={() => {
                      setRecentFilterMode('opened');
                      if (hasSearched) handleClearSearch();
                      setNotice(recentlyOpened.length > 0 ? `Showing ${recentlyOpened.length} recently opened files` : 'No opened files yet in session. Open any file to add it here.');
                    }}
                  >
                    Recently opened {recentlyOpened.length > 0 ? `(${recentlyOpened.length})` : ''}
                  </button>
                  <button
                    className={recentFilterMode === 'indexed' && !hasSearched ? 'active' : ''}
                    type="button"
                    onClick={() => {
                      setRecentFilterMode('indexed');
                      setSortOption('date');
                      if (hasSearched) handleClearSearch();
                      setNotice('Files sorted by latest indexed date');
                    }}
                  >
                    Recently indexed
                  </button>
                  <button type="button" onClick={() => setView('history')}>
                    Search history
                  </button>
                </div>

                <div className="view-actions">
                  <button
                    type="button"
                    onClick={() => {
                      const next =
                        sortOption === 'relevance'
                          ? 'az'
                          : sortOption === 'az'
                          ? 'za'
                          : sortOption === 'za'
                          ? 'date'
                          : sortOption === 'date'
                          ? 'size'
                          : 'relevance';
                      setSortOption(next);
                      setNotice(`Sorting: ${next.toUpperCase()}`);
                    }}
                    title="Change sort"
                  >
                    <ArrowUpDown className="h-4 w-4" aria-hidden />
                    <span>
                      {sortOption === 'az'
                        ? 'A–Z'
                        : sortOption === 'za'
                        ? 'Z–A'
                        : sortOption === 'date'
                        ? 'Date'
                        : sortOption === 'size'
                        ? 'Size'
                        : 'Relevance'}
                    </span>
                  </button>

                  <button
                    className={compact ? 'active' : ''}
                    type="button"
                    onClick={() => setCompact((v) => !v)}
                    aria-label="Toggle grid or list view"
                    title={compact ? 'Switch to Grid View' : 'Switch to Compact View'}
                  >
                    {compact ? <LayoutGrid className="h-4 w-4" aria-hidden /> : <List className="h-4 w-4" aria-hidden />}
                  </button>
                </div>
              </div>

              {/* Loading State */}
              {isSearching ? (
                <div className="py-20 flex flex-col items-center justify-center text-gray-500 gap-3">
                  <span className="greeting-mark" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="text-sm font-medium">Searching…</span>
                </div>
              ) : visibleFiles.length > 0 ? (
                <div className={`file-grid ${compact ? 'compact' : ''}`}>
                  {visibleFiles.map((file, index) => {
                    const kind = getFileKind(file);
                    const isSelected = selectedFile?.file_id === file.file_id;

                    return (
                      <button
                        key={file.file_id || `${file.path}-${index}`}
                        className={`file-card ${isSelected ? 'selected' : ''}`}
                        type="button"
                        onClick={() => setSelectedFile(file)}
                        style={{ animationDelay: `${Math.min(index * 30, 300)}ms` }}
                      >
                        {/* The picture, or a dark tile with a 3D icon */}
                        <span className={`file-preview${kind === 'image' ? ' photo' : ''}`}>
                          {file.is_locked && (
                            <span className="lock-badge" title="Protected file">
                              <Lock className="h-3.5 w-3.5" aria-hidden />
                            </span>
                          )}
                          {kind === 'image' ? (
                            <img
                              src={apiClient.getThumbnailUrl(file.file_id, 320)}
                              alt={file.filename}
                              loading="lazy"
                              style={file.blur_preview || file.is_locked ? { filter: 'blur(16px)' } : undefined}
                              onError={(e) => {
                                // Graceful fallback to Figma geometric mountain line-art
                                (e.currentTarget as HTMLElement).style.display = 'none';
                                const parent = e.currentTarget.parentElement;
                                if (parent && !parent.querySelector('.mountain-art')) {
                                  const art = document.createElement('span');
                                  art.className = 'mountain-art';
                                  art.innerHTML = '<i/><i/><i/>';
                                  parent.appendChild(art);
                                }
                              }}
                            />
                          ) : (
                            <span className={kind === 'archive' ? 'archive-preview' : 'document-preview'}>
                              <Icon3D name={FILE_ICON_3D[kind]} size={56} float />
                              <span className="tag">{(file.extension || kind).toUpperCase().replace('.', '')}</span>
                            </span>
                          )}

                          {/* Open straight away */}
                          <span
                            className="file-menu"
                            title="Open file"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenFile(file.path, false, file);
                            }}
                          >
                            <ExternalLink className="h-4 w-4" aria-hidden />
                          </span>
                        </span>

                        {/* Name, then type, size and when */}
                        <span className="file-info">
                          <span>
                            <strong>{file.filename}</strong>
                          </span>
                          <span>
                            <small>
                              {(file.extension || 'FILE').toUpperCase().replace('.', '')} | {formatBytes(file.size_bytes)} |{' '}
                              {formatRelativeTime(file.modified_at || file.created_at)}
                            </small>
                            {file.relevance_score > 0 && (
                              <small className="match">{Math.round(file.relevance_score * 100)}%</small>
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })}

                  {/* Drop Card at end of grid */}
                  <button
                    className="drop-card"
                    type="button"
                    onClick={() => setShowAddFolderModal(true)}
                    title="Add local folder to library"
                  >
                    <span>
                      <Plus className="h-5 w-5" aria-hidden />
                    </span>
                    <strong>Add a folder</strong>
                    <small>Index more of your computer</small>
                  </button>
                </div>
              ) : (
                <div className="empty-state">
                  <Icon3D name="file-text-black" size={56} float />
                  <strong>No files found</strong>
                  <p>Try different words, or add a folder to index.</p>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      handleClearSearch();
                      setActiveCategory('ALL');
                    }}
                  >
                    Clear search
                  </button>
                </div>
              )}
            </section>
          )}
        </section>

        {/* 4. Slide-in Preview Drawer */}
        {selectedFile && (
          <PreviewDrawer
            file={selectedFile}
            onClose={() => setSelectedFile(null)}
            onOpenFile={(path, reveal) => handleOpenFile(path, reveal, selectedFile)}
            onUnlockRequest={() => {
              setPasswordModalMode(privacyStatus.is_configured ? 'verify' : 'setup');
              setShowPasswordModal(true);
            }}
          />
        )}

        {/* 5. Settings Modal Dialog */}
        {showSettingsModal && (
          <div className="modal-backdrop" onClick={() => setShowSettingsModal(false)}>
            <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
              <div className="mb-5 flex items-center gap-3">
                <IconSquare name="setting-white" small />
                <h3 className="flex-1 text-xl font-semibold tracking-tight text-gray-900">Settings</h3>
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  aria-label="Close"
                  className="flex h-9 w-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>

              <SettingsDialog
                systemStatus={systemStatus}
                animationEnabled={animationEnabled}
                onToggleAnimation={() => setAnimationEnabled((v) => !v)}
                cursorTrailEnabled={cursorTrailEnabled}
                onToggleCursorTrail={() => setCursorTrailEnabled((v) => !v)}
                defaultViewMode={compact ? 'list' : 'grid'}
                onChangeDefaultView={(m) => setCompact(m === 'list')}
                privacyToken={privacyToken}
                onPrivacyUnlocked={handlePrivacyUnlocked}
              />
            </div>
          </div>
        )}

        {/* 5.5. Password / Privacy Modal */}
        <PasswordModal
          isOpen={showPasswordModal}
          mode={passwordModalMode}
          onClose={() => {
            setShowPasswordModal(false);
            setPendingProtectedAction(null);
          }}
          onSuccess={handlePrivacyUnlocked}
        />

        {/* 6. Add Folder Modal Dialog */}
        {showAddFolderModal && (
          <div className="modal-backdrop" onClick={() => setShowAddFolderModal(false)}>
            <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
              <div className="mb-3 flex items-center gap-3">
                <IconSquare name="notebook-white" small />
                <h3 className="flex-1 text-xl font-semibold tracking-tight text-gray-900">Add a folder</h3>
                <button
                  type="button"
                  onClick={() => setShowAddFolderModal(false)}
                  aria-label="Close"
                  className="flex h-9 w-9 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                >
                  <X className="h-5 w-5" aria-hidden />
                </button>
              </div>

              <p className="mb-4 text-sm text-gray-500">
                Type the full path of a folder on your computer. i-file reads, indexes and watches it, so you can search
                its files by words, pictures and people.
              </p>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const input = (e.currentTarget.elements.namedItem('folderPath') as HTMLInputElement)
                    ?.value;
                  if (input && input.trim()) {
                    handleAddFolder(input.trim());
                  }
                }}
                className="space-y-4"
              >
                <div className="flex gap-2">
                  <input
                    name="folderPath"
                    type="text"
                    placeholder="e.g. C:\Users\space\Documents or D:\Projects"
                    className="h-11 w-full rounded-md border border-gray-300 bg-white px-3.5 text-[15px] text-gray-900 placeholder:text-gray-400 focus:border-gray-500 focus:outline-none"
                    autoFocus
                  />
                  <button
                    type="button"
                    className="btn btn-secondary shrink-0"
                    onClick={async (e) => {
                      const form = e.currentTarget.form;
                      try {
                        const chosen = await pickFolder();
                        const field = form?.elements.namedItem('folderPath') as HTMLInputElement | null;
                        if (chosen && field) field.value = chosen;
                      } catch (err) {
                        setNotice(err instanceof Error ? err.message : 'Could not open the folder picker');
                      }
                    }}
                  >
                    Browse…
                  </button>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddFolderModal(false)}
                    className="btn btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                  >
                    Add and index
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* 7. Hidden File Input for quick extractions */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="visually-hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              setNotice(`${e.target.files.length} files selected`);
            }
          }}
        />

        {/* 8. Floating Cursor File-Tag Trail Effect */}
        <CursorTrailOverlay enabled={cursorTrailEnabled} />

        {/* 8.5. Command Palette, Shortcuts & Quick Dock add-ons */}
        <QuickDock
          onOpenCommand={() => setCommandPaletteOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
        />
        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
          items={commandItems}
          onSubmitQuery={handleCommandSearch}
        />
        <KeyboardShortcuts open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

        {/* 9. Figma Styled Toast Notification */}
        {notice && (
          <div className="toast">
            <span>✓</span>
            {notice}
          </div>
        )}
      </main>
    </ErrorBoundary>
  );
};

export default App;
