export class HttpError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function asyncHandler(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      return next(new HttpError(400, 'validation-error', 'Certaines informations sont invalides.', result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }))));
    }
    req.validated = result.data;
    return next();
  };
}

export function notFoundHandler(req, res, next) {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: { code: 'not-found', message: 'Ressource introuvable.' } });
  }
  return next();
}
