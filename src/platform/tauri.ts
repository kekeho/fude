import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ask } from '@tauri-apps/plugin-dialog'
import type { Backend, ExportStep } from './backend'
import { route } from '../ai'
import { decode, type Taken } from '../intake'
import { t } from '../i18n'
import { TOUCH } from './screen'

/** 閉じられる窓があるか。タッチ画面の付いた Windows や Linux のパソコンは、指でも使えるが、窓もある。 */
const WINDOWED = !TOUCH || /Windows NT|X11/.test(navigator.userAgent)

export const tauriBackend: Backend = {
  kind: 'app',
  setLanguage: (lang) => invoke('set_language', { lang }),
  currentProject: () => invoke('current_project'),
  pickProject: () => invoke('pick_project'),
  createProject: (name, files) => invoke('create_project', { name, files: Object.entries(files) }),
  openManual: () => invoke('open_manual'),
  recentProjects: () => invoke('recent_projects'),
  openRecent: (path) => invoke('open_recent', { path }),
  awaited: () => invoke('awaited'),
  rivals: () => invoke('rivals'),
  settle: (path) => invoke('settle', { path }),
  onMenu(handler) {
    const stop = listen<string>('menu', (e) => handler(e.payload))
    return () => void stop.then((f) => f())
  },
  readText: (path) => invoke('read_text', { path }),
  readBytes: async (path) => new Uint8Array(await invoke<ArrayBuffer>('read_bytes', { path })),
  writeText: (path, text, expected) => invoke('write_text', { path, text, expected }),
  listSources: () => invoke('list_sources'),
  importSources: () => invoke('import_sources'),
  async takeManuscript() {
    const got = await invoke<{ name: string; kind: Taken['kind']; commented: boolean; text: string | null; bytes: number[] | null } | null>('take_manuscript')
    return got && { name: got.name, kind: got.kind, commented: got.commented, text: got.text ?? decode(new Uint8Array(got.bytes ?? [])) }
  },
  addFile: (folder, name, data) => invoke('add_file', data, { headers: { folder, name: encodeURIComponent(name) } }),
  putFigure: (path, data) => invoke('put_figure', data, { headers: { path: encodeURIComponent(path) } }),
  ...(!TOUCH && { svgToPdf: async (svg) => new Uint8Array(await invoke<ArrayBuffer>('svg_to_pdf', { svg })) }),
  kana: (text) => invoke('kana', { text }),
  askAi: async ({ system, prompt, schema }) =>
    JSON.parse(await invoke<string>('ask_ai', { ...route(), system, prompt, schema: JSON.stringify(schema) })),
  cancelAi: () => invoke('cancel_ai'),
  aiState: () => invoke('ai_state'),
  aiModels: (api) => invoke('ai_models', { api }),
  keepAiKey: (api, key) => invoke('keep_ai_key', { api, key }),
  async preview(path, folder, tell) {
    const stop = await listen<[number, number]>('preview', (e) => tell(...e.payload))
    try {
      await invoke('preview', { path, folder })
    } finally {
      stop()
    }
  },
  textlint: (path, text) => invoke('textlint', { path, text }),
  git: {
    state: () => invoke('git_state'),
    init: () => invoke('git_init'),
    identify: (name, email) => invoke('git_identify', { name, email }),
    log: (limit, skip, auto = false) => invoke('git_log', { limit, skip, auto }),
    versions: (path, limit) => invoke('git_versions', { path, limit }),
    show: (id, path, parent) => invoke('git_show', { id, path, parent }),
    commit: (message, paths) => invoke('git_commit', { message, paths }),
    snapshot: (paths) => invoke('git_snapshot', { paths }),
    sync: (secret, choices) => invoke('git_sync', { secret, choices }),
    setRemote: (url) => invoke('git_set_remote', { url }),
    peek: () => invoke('git_peek'),
    exchange: () => invoke('git_exchange'),
    moveOut: () => invoke('git_move_out'),
    clone: (url, secret) => invoke('git_clone', { url, secret }),
    progress: () => invoke('git_progress'),
  },
  cover: {
    fonts: () => invoke('cover_fonts'),
    shape: (lines, style) => invoke('cover_shape', { lines, style }),
    outlined: (svg) => invoke('cover_outlined', { svg }),
    export: (svg) => invoke('cover_export', { svg, folder: '' }),
  },
  exporter: {
    profiles: (folder) => invoke('export_profiles', { folder }),
    async run(folder, format, profile, tell) {
      const stop = await listen<ExportStep>('export', (e) => tell(e.payload))
      try {
        return await invoke<string>('export_book', { folder, format, profile })
      } finally {
        stop()
      }
    },
    cancel: () => invoke('cancel_export'),
    open: (path, reveal) => invoke('open_file', { path, reveal }),
    site: () => invoke('open_quarto_site'),
  },
  setFullscreen: async (on) => {
    if (!TOUCH) await getCurrentWindow().setFullscreen(on)
  },
  updates: TOUCH ? undefined : { fetch: () => invoke('update_fetch'), restart: () => invoke('update_restart') },
  onClose(handler) {
    if (!WINDOWED) return
    void getCurrentWindow().onCloseRequested(async (event) => {
      event.preventDefault()
      if (await handler()) await getCurrentWindow().destroy()
    })
  },
  closeWindow: () => void (WINDOWED && getCurrentWindow().close()),
  confirm: (message, ok) => ask(message, { title: 'fude', kind: 'warning', okLabel: ok, cancelLabel: t('キャンセル') }),
}
