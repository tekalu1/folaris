import { Hono } from 'hono'
import { userOf } from '../local-user'
import { appendUpload, beginUpload, uploadStatus } from '../uploads/sessions'
import { jsonBody } from './body'

export const uploadRoutes = new Hono()

uploadRoutes.post('/uploads', async c => c.json(await beginUpload(userOf(c), await jsonBody(c)), 201))
uploadRoutes.get('/uploads/:uploadId', c => c.json(uploadStatus(userOf(c), c.req.param('uploadId'))))
uploadRoutes.put('/uploads/:uploadId', async c => c.json(await appendUpload(
  userOf(c), c.req.param('uploadId'), Number(c.req.query('offset') ?? c.req.header('upload-offset') ?? NaN), c.req.raw,
)))
