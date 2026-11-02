import type { Response } from 'express'
import { success } from '../../utils/response'
import type { AuthRequest } from '../../middleware/auth'
import * as formLayoutService from './form-layout.service'

export async function getFormLayouts(req: AuthRequest, res: Response) {
  const result = await formLayoutService.getFormLayouts(req, String(req.query.modelId || ''))
  res.json(success(result))
}

export async function getActiveFormLayout(req: AuthRequest, res: Response) {
  const result = await formLayoutService.getActiveFormLayout(req, String(req.query.modelId || ''))
  res.json(success(result))
}

export async function createFormLayout(req: AuthRequest, res: Response) {
  const result = await formLayoutService.createFormLayout(req, req.body)
  res.json(success(result, '创建成功'))
}

export async function updateFormLayout(req: AuthRequest, res: Response) {
  const result = await formLayoutService.updateFormLayout(req, req.params.id, req.body)
  res.json(success(result, '更新成功'))
}

export async function deleteFormLayout(req: AuthRequest, res: Response) {
  await formLayoutService.deleteFormLayout(req, req.params.id)
  res.json(success(null, '删除成功'))
}

export async function activateFormLayout(req: AuthRequest, res: Response) {
  const result = await formLayoutService.activateFormLayout(req, req.params.id)
  res.json(success(result, '已设为生效'))
}

export async function copyFormLayout(req: AuthRequest, res: Response) {
  const result = await formLayoutService.copyFormLayout(req, req.params.id)
  res.json(success(result, '复制成功'))
}
