'use strict';

function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const errors = result.error.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      }));
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: errors[0]?.message || 'Dữ liệu đầu vào không hợp lệ.',
        errors,
      });
    }
    req[source] = result.data;
    return next();
  };
}

module.exports = { validate };
