import React from 'react'
import { FileText, FileImage, FileSpreadsheet, X } from 'lucide-react'

const allowed = 'txt,md,csv,tsv,json,log,py,js,jsx,ts,tsx,css,yaml,yml,pdf,png,jpg,jpeg,webp'.split(',')
export const acceptFiles = allowed.map((ext) => '.' + ext).join(',')
export function validateFiles(files) {
  if (files.length > 4 || files.reduce((total, file) => total + file.size, 0) > 3 * 1024 * 1024)
    return 'Choose up to four files, 3 MB total.'
  if (files.some((f) => !f.size || !allowed.includes(f.name.split('.').at(-1).toLowerCase())))
    return 'Choose a nonempty image, PDF, text, spreadsheet (CSV) or code file.'
}
export async function encodeFiles(files) {
  return Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(Error('Couldn’t open ' + file.name))
          reader.onload = () => resolve({ name: file.name, data: reader.result.split(',')[1] })
          reader.readAsDataURL(file)
        }),
    ),
  )
}
export function FileLabel({ file }) {
  const suffix = file.name.split('.').at(-1).toUpperCase()
  const Icon = ['JPG', 'JPEG', 'PNG', 'WEBP'].includes(suffix)
    ? FileImage
    : ['CSV', 'TSV'].includes(suffix)
      ? FileSpreadsheet
      : FileText
  return (
    <>
      <span className="file-symbol">
        <Icon size={18} />
      </span>
      <span className="file-label">
        <strong title={file.name}>{file.name}</strong>
        {file.size > 0 && (
          <small>
            {suffix} ·{' '}
            {file.size < 1024 * 1024
              ? Math.ceil(file.size / 1024) + ' KB'
              : (file.size / 1048576).toFixed(1) + ' MB'}
          </small>
        )}
      </span>
    </>
  )
}
export function Attached({ files, remove, busy, direct }) {
  if (!files.length) return null
  return (
    <section className="queued-files" aria-label="Attachments">
      <div>
        {files.map((file, i) => (
          <div className="file-chip" key={i}>
            <FileLabel file={file} />
            <button
              className="icon"
              type="button"
              aria-label={'Remove ' + file.name}
              disabled={busy}
              onClick={() => remove(i)}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      <small>
        {direct
          ? 'Only you and Rally can open these files.'
          : 'Group members can download these files. Mention Rally to analyze them.'}
      </small>
    </section>
  )
}
