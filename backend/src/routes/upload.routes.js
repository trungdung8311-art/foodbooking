'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const config = require('../config/env');
const { requireAuth } = require('../middlewares/auth');

const router = express.Router();

const ALLOWED_FOLDERS = new Set(['avatars', 'menu_items', 'restaurants', 'reviews']);
const ALLOWED_MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
    files: 1,
  },
});

// POST /api/upload?folder=menu_items
router.post('/', requireAuth, upload.single('image'), (req, res, next) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn file ảnh để tải lên.' });
    }

    const folder = String(req.query.folder || req.body?.folder || 'menu_items');
    if (!ALLOWED_FOLDERS.has(folder)) {
      return res.status(400).json({ success: false, message: 'Thư mục upload không hợp lệ.' });
    }

    const ext = ALLOWED_MIME_EXT[req.file.mimetype];
    if (!ext) {
      return res.status(400).json({
        success: false,
        message: 'Chỉ hỗ trợ định dạng ảnh JPG, PNG, WEBP, GIF.',
      });
    }

    const targetDir = path.resolve(config.uploadDir, folder);
    fs.mkdirSync(targetDir, { recursive: true });

    const filename = `img_${crypto.randomBytes(10).toString('hex')}_${Date.now()}${ext}`;
    const fullPath = path.join(targetDir, filename);
    fs.writeFileSync(fullPath, req.file.buffer);

    return res.status(201).json({
      success: true,
      message: 'Tải ảnh lên thành công.',
      filename,
      url: `/uploads/${folder}/${filename}`,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
