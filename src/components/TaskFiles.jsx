import { useEffect, useRef, useState } from 'react'
import { Paperclip, Upload, FileSpreadsheet, FileText, FileImage, File as FileIcon, Download, Trash2, Loader } from 'lucide-react'
import { supabase } from '../supabase.js'
import { useApp } from '../store.js'
import { fmtDateTime } from '../constants.js'

const BUCKET = 'task-files'
const MAX = 20 * 1024 * 1024
const ACCEPT = '.xlsx,.xls,.csv,.doc,.docx,.pdf,.txt,.rtf,.odt,.ods,image/*'
const OK_EXT = /\.(xlsx|xls|csv|doc|docx|pdf|txt|rtf|odt|ods|png|jpe?g|gif|webp|heic|bmp|svg)$/i

const kind = (f) => {
  const n = (f.name || '').toLowerCase()
  if ((f.mime || '').startsWith('image/') || /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/.test(n)) return 'img'
  if (/\.(xlsx|xls|csv|ods)$/.test(n)) return 'xls'
  if (/\.(docx?|rtf|odt)$/.test(n)) return 'doc'
  if (/\.pdf$/.test(n)) return 'pdf'
  if (/\.txt$/.test(n)) return 'txt'
  return 'file'
}
const ICON = { img: FileImage, xls: FileSpreadsheet, doc: FileText, pdf: FileText, txt: FileText, file: FileIcon }
const size = (b) => (b < 1024 ? `${b} Б` : b < 1048576 ? `${Math.round(b / 1024)} КБ` : `${(b / 1048576).toFixed(1)} МБ`)
// В пути Storage только латиница и цифры — исходное имя храним в таблице
const safe = (n) => n.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-80) || 'file'

// Файлы задачи: загрузка кнопкой или перетаскиванием, превью картинок, скачивание, удаление
export default function TaskFiles({ taskId, canUpload }) {
  const { me, nameOf, toast } = useApp()
  const isManager = me.role === 'manager'
  const [files, setFiles] = useState([])
  const [thumbs, setThumbs] = useState({})
  const [busy, setBusy] = useState(0)
  const [drag, setDrag] = useState(false)
  const input = useRef(null)

  const load = async () => {
    const { data } = await supabase.from('task_files').select('*').eq('task_id', taskId).order('created_at')
    setFiles(data || [])
    const imgs = (data || []).filter((f) => kind(f) === 'img')
    if (imgs.length) {
      const { data: urls } = await supabase.storage.from(BUCKET).createSignedUrls(imgs.map((f) => f.path), 3600)
      setThumbs(Object.fromEntries((urls || []).filter((u) => u.signedUrl).map((u) => [u.path, u.signedUrl])))
    }
  }
  useEffect(() => { load() }, [taskId]) // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (list) => {
    const arr = [...list]
    const bad = arr.filter((f) => !OK_EXT.test(f.name))
    const big = arr.filter((f) => f.size > MAX)
    if (bad.length) toast(`Этот тип файла не поддерживается: ${bad.map((f) => f.name).join(', ')}`, true)
    if (big.length) toast(`Файл больше 20 МБ: ${big.map((f) => f.name).join(', ')}`, true)
    const good = arr.filter((f) => OK_EXT.test(f.name) && f.size <= MAX)
    if (!good.length) return
    setBusy((b) => b + good.length)
    for (const f of good) {
      const path = `${taskId}/${crypto.randomUUID()}-${safe(f.name)}`
      const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type || undefined, upsert: false })
      if (up.error) { toast(`Не загрузился ${f.name}: ${up.error.message}`, true); setBusy((b) => b - 1); continue }
      const { error } = await supabase.from('task_files').insert({ task_id: taskId, name: f.name, path, size: f.size, mime: f.type || null, uploaded_by: me.id })
      if (error) { await supabase.storage.from(BUCKET).remove([path]); toast(`Не сохранился ${f.name}: ${error.message}`, true) }
      setBusy((b) => b - 1)
    }
    load()
  }

  const open = async (f, dl) => {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(f.path, 600, dl ? { download: f.name } : undefined)
    if (error) return toast(error.message, true)
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  const remove = async (f) => {
    if (!confirm(`Удалить файл «${f.name}»?`)) return
    await supabase.storage.from(BUCKET).remove([f.path])
    const { error } = await supabase.from('task_files').delete().eq('id', f.id)
    if (error) return toast(error.message, true)
    setFiles((x) => x.filter((y) => y.id !== f.id))
  }

  const onDrop = (e) => { e.preventDefault(); setDrag(false); if (canUpload && e.dataTransfer.files?.length) upload(e.dataTransfer.files) }

  return (
    <div className={`task-files${drag ? ' drag' : ''}`}
      onDragOver={(e) => { if (canUpload) { e.preventDefault(); setDrag(true) } }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
      <div className="peek-sec-head">
        <Paperclip size={16} /> Файлы {files.length > 0 && <span className="count">{files.length}</span>}
        <span className="grow" />
        {canUpload && <button className="btn sm" onClick={() => input.current?.click()} disabled={busy > 0}>{busy ? <Loader size={14} className="spin-ic" /> : <Upload size={14} />} {busy ? `Загрузка… ${busy}` : 'Прикрепить'}</button>}
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => (upload(e.target.files), (e.target.value = ''))} />
      </div>
      {files.length > 0 ? (
        <div className="file-grid">
          {files.map((f) => {
            const k = kind(f)
            const I = ICON[k]
            return (
              <div key={f.id} className={`file-tile k-${k}`} title={`${f.name} · ${size(f.size)} · ${nameOf(f.uploaded_by)} · ${fmtDateTime(f.created_at)}`}>
                <button className="file-main" onClick={() => open(f)}>
                  {k === 'img' && thumbs[f.path] ? <img src={thumbs[f.path]} alt="" /> : <span className="file-ic"><I size={22} /></span>}
                  <span className="file-meta"><span className="file-name">{f.name}</span><span className="faint small">{size(f.size)} · {nameOf(f.uploaded_by)}</span></span>
                </button>
                <div className="file-acts">
                  <button className="btn ghost icon sm" title="Скачать" onClick={() => open(f, true)}><Download size={14} /></button>
                  {(f.uploaded_by === me.id || isManager) && <button className="btn ghost icon sm" title="Удалить" onClick={() => remove(f)}><Trash2 size={14} /></button>}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        canUpload && <button className="file-drop" onClick={() => input.current?.click()}>Перетащите файлы сюда или нажмите, чтобы выбрать: Excel, Word, PDF, картинки, текст. До 20 МБ.</button>
      )}
      {!files.length && !canUpload && <div className="faint small">Файлов нет</div>}
    </div>
  )
}
