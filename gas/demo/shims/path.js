module.exports = { join: (...a) => a.join('/'), dirname: p => String(p).replace(/\/[^/]*$/, '') };
