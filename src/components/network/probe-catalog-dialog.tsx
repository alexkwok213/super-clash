import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'

import type { ProbeTarget } from '@/services/bindings'

import {
  type CatalogChoice,
  choicesInCategory,
  normalizeProbeUrl,
  presetServices,
  type ProbeCatalog,
  probeTargetKey,
  removeProbeCategory,
} from './probe-targets'

type Category = ProbeCatalog['categories'][number]

type Editor =
  | { kind: 'category'; original?: Category; name: string }
  | {
      kind: 'point'
      original?: CatalogChoice
      name: string
      method: string
      url: string
      categoryId: string | null
    }
  | { kind: 'removeCategory'; category: Category }
  | { kind: 'removePoint'; choice: CatalogChoice }

export function ProbeCatalogDialog({
  catalog,
  initialCategory,
  onChange,
  onClose,
}: {
  catalog: ProbeCatalog
  initialCategory: string
  onChange: (
    catalog: ProbeCatalog,
    previous?: ProbeTarget,
    replacement?: ProbeTarget,
  ) => void
  onClose: () => void
}) {
  const [categoryId, setCategoryId] = useState(
    initialCategory === 'selected' ? 'all' : initialCategory,
  )
  const [editor, setEditor] = useState<Editor | null>(null)
  const activeCategory = catalog.categories.find(({ id }) => id === categoryId)
  const points = choicesInCategory(catalog, categoryId)
  const labels = new Map(catalog.categories.map(({ id, label }) => [id, label]))
  const error =
    editor?.kind === 'category'
      ? categoryError(editor.name, catalog.categories, editor.original?.id)
      : editor?.kind === 'point'
        ? pointError(editor, catalog)
        : null

  function openPoint(choice?: CatalogChoice) {
    setEditor({
      kind: 'point',
      original: choice,
      name: choice?.name ?? '',
      method: choice?.target.kind === 'builtin' ? choice.target.value : 'url',
      url: choice?.target.kind === 'url' ? choice.target.value : '',
      categoryId: choice
        ? choice.categoryId
        : (activeCategory?.id ??
          (categoryId === 'all' && labels.has('custom') ? 'custom' : null)),
    })
  }

  function submitEditor() {
    if (!editor || error) return
    if (editor.kind === 'category') {
      const next = {
        id: editor.original?.id ?? crypto.randomUUID(),
        label: editor.name.trim(),
      }
      onChange({
        ...catalog,
        categories: editor.original
          ? catalog.categories.map((item) =>
              item.id === next.id ? next : item,
            )
          : [...catalog.categories, next],
      })
      setCategoryId(next.id)
    } else if (editor.kind === 'point') {
      const target = editedTarget(editor)
      if (!target) return
      const key = editor.original && probeTargetKey(editor.original.target)
      const next: CatalogChoice = {
        target,
        categoryId: editor.categoryId,
        name:
          editor.name.trim() ||
          (target.kind === 'url'
            ? new URL(target.value).hostname
            : (presetServices.find(
                (service) => service.target.value === target.value,
              )?.name ?? target.value)),
      }
      onChange(
        {
          ...catalog,
          choices: key
            ? catalog.choices.map((choice) =>
                probeTargetKey(choice.target) === key ? next : choice,
              )
            : [...catalog.choices, next],
        },
        editor.original?.target,
        next.target,
      )
      if (categoryId !== 'all') setCategoryId(next.categoryId ?? 'unassigned')
    } else if (editor.kind === 'removeCategory') {
      onChange(removeProbeCategory(catalog, editor.category.id))
      setCategoryId(points.length ? 'unassigned' : 'all')
    } else {
      const key = probeTargetKey(editor.choice.target)
      onChange(
        {
          ...catalog,
          choices: catalog.choices.filter(
            (choice) => probeTargetKey(choice.target) !== key,
          ),
        },
        editor.choice.target,
      )
    }
    setEditor(null)
  }

  const deleting =
    editor?.kind === 'removeCategory' || editor?.kind === 'removePoint'
  const title =
    editor?.kind === 'category'
      ? editor.original
        ? '编辑分类'
        : '新增分类'
      : editor?.kind === 'point'
        ? editor.original
          ? '编辑测试点'
          : '新增测试点'
        : editor?.kind === 'removeCategory'
          ? `删除「${editor.category.label}」？`
          : editor?.kind === 'removePoint'
            ? `删除「${editor.choice.name}」？`
            : '管理测试点'

  return (
    <Dialog
      open
      fullWidth
      maxWidth={editor ? 'xs' : 'md'}
      aria-labelledby="probe-catalog-title"
      onClose={() => (editor ? setEditor(null) : onClose())}
    >
      <DialogTitle id="probe-catalog-title">{title}</DialogTitle>
      {editor ? (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submitEditor()
          }}
        >
          <DialogContent>
            {editor.kind === 'category' && (
              <TextField
                autoFocus
                fullWidth
                size="small"
                margin="dense"
                label="分类名称"
                value={editor.name}
                error={Boolean(editor.name.trim() && error)}
                helperText={editor.name.trim() && error}
                onChange={(event) =>
                  setEditor({ ...editor, name: event.target.value })
                }
              />
            )}
            {editor.kind === 'point' && (
              <Stack spacing={1.5} sx={{ pt: 0.5 }}>
                <TextField
                  select
                  size="small"
                  label="检测方式"
                  value={editor.method}
                  onChange={(event) =>
                    setEditor({ ...editor, method: event.target.value })
                  }
                >
                  <MenuItem value="url">HTTPS 网页</MenuItem>
                  {presetServices.map(({ name, target }) => (
                    <MenuItem key={target.value} value={target.value}>
                      {name} · 服务解锁
                    </MenuItem>
                  ))}
                </TextField>
                {editor.method === 'url' && (
                  <TextField
                    size="small"
                    label="HTTPS 网址"
                    value={editor.url}
                    error={Boolean(editor.url.trim() && error)}
                    helperText={editor.url.trim() && error}
                    onChange={(event) =>
                      setEditor({ ...editor, url: event.target.value })
                    }
                  />
                )}
                {editor.method !== 'url' && error && (
                  <Typography role="alert" color="error" variant="body2">
                    {error}
                  </Typography>
                )}
                <TextField
                  size="small"
                  label="显示名称（可选）"
                  value={editor.name}
                  onChange={(event) =>
                    setEditor({ ...editor, name: event.target.value })
                  }
                />
                <TextField
                  select
                  size="small"
                  label="所属分类"
                  value={editor.categoryId ?? 'unassigned'}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      categoryId:
                        event.target.value === 'unassigned'
                          ? null
                          : event.target.value,
                    })
                  }
                >
                  {catalog.categories.map(({ id, label }) => (
                    <MenuItem key={id} value={id}>
                      {label}
                    </MenuItem>
                  ))}
                  <MenuItem value="unassigned">未分类</MenuItem>
                </TextField>
              </Stack>
            )}
            {editor.kind === 'removeCategory' && (
              <Typography>
                {points.length
                  ? `该分类下的 ${points.length} 个测试点将移到「未分类」。`
                  : '此分类为空。'}
              </Typography>
            )}
            {editor.kind === 'removePoint' && (
              <Typography>该测试点将从列表和本次选择中移除。</Typography>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEditor(null)}>取消</Button>
            <Button
              type="submit"
              variant="contained"
              color={deleting ? 'error' : 'primary'}
              disabled={Boolean(error)}
            >
              {deleting ? '删除' : '保存'}
            </Button>
          </DialogActions>
        </form>
      ) : (
        <>
          <DialogContent dividers>
            <Stack spacing={1.5}>
              <Stack
                direction="row"
                sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}
              >
                <TextField
                  select
                  size="small"
                  label="分类"
                  value={categoryId}
                  onChange={(event) => setCategoryId(event.target.value)}
                  sx={{ minWidth: 128 }}
                >
                  <MenuItem value="all">全部</MenuItem>
                  {catalog.categories.map(({ id, label }) => (
                    <MenuItem key={id} value={id}>
                      {label}
                    </MenuItem>
                  ))}
                  <MenuItem value="unassigned">未分类</MenuItem>
                </TextField>
                <Button
                  size="small"
                  onClick={() => setEditor({ kind: 'category', name: '' })}
                >
                  新增分类
                </Button>
                {activeCategory && (
                  <>
                    <Button
                      size="small"
                      onClick={() =>
                        setEditor({
                          kind: 'category',
                          original: activeCategory,
                          name: activeCategory.label,
                        })
                      }
                    >
                      编辑分类
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      onClick={() =>
                        setEditor({
                          kind: 'removeCategory',
                          category: activeCategory,
                        })
                      }
                    >
                      删除分类
                    </Button>
                  </>
                )}
                <Button
                  size="small"
                  variant="outlined"
                  sx={{ ml: 'auto' }}
                  onClick={() => openPoint()}
                >
                  新增测试点
                </Button>
              </Stack>
              <Stack divider={<Divider flexItem />} aria-label="分类测试点">
                {points.length === 0 && (
                  <Typography variant="body2" color="text.secondary">
                    该分类暂无测试点。
                  </Typography>
                )}
                {points.map((choice) => (
                  <Stack
                    key={probeTargetKey(choice.target)}
                    direction="row"
                    sx={{ alignItems: 'center', py: 0.75, gap: 0.5 }}
                  >
                    <Box
                      sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {choice.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {categoryId === 'all' &&
                          `${labels.get(choice.categoryId ?? '') ?? '未分类'} · `}
                        {choice.target.kind === 'builtin'
                          ? '服务解锁'
                          : choice.target.value}
                      </Typography>
                    </Box>
                    <Button
                      size="small"
                      aria-label={`编辑 ${choice.name}`}
                      onClick={() => openPoint(choice)}
                    >
                      编辑
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      aria-label={`删除 ${choice.name}`}
                      onClick={() => setEditor({ kind: 'removePoint', choice })}
                    >
                      删除
                    </Button>
                  </Stack>
                ))}
              </Stack>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>完成</Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  )
}

function categoryError(
  label: string,
  categories: readonly Category[],
  current?: string,
) {
  const name = label.trim().toLowerCase()
  if (!name) return '请输入分类名称'
  if (
    ['全部', '已选', '未分类'].includes(name) ||
    categories.some(
      ({ id, label }) => id !== current && label.toLowerCase() === name,
    )
  )
    return '已有同名分类'
  return null
}

function editedTarget(
  editor: Extract<Editor, { kind: 'point' }>,
): ProbeTarget | null {
  if (editor.method !== 'url') return { kind: 'builtin', value: editor.method }
  const value = normalizeProbeUrl(editor.url)
  return value ? { kind: 'url', value } : null
}

function pointError(
  editor: Extract<Editor, { kind: 'point' }>,
  catalog: ProbeCatalog,
) {
  const target = editedTarget(editor)
  if (!target) return '请输入有效的 HTTPS 网址'
  const key = probeTargetKey(target)
  return editor.original && probeTargetKey(editor.original.target) === key
    ? null
    : catalog.choices.some((choice) => probeTargetKey(choice.target) === key)
      ? '该测试点已存在，可编辑其所属分类'
      : null
}
