const _ = require('lodash');
const isPlainObject = require('lodash/isPlainObject');
const fs = require('fs');
const fsExtra = require('fs-extra');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { ipcMain, app } = require('electron');
const {
  parseRequest,
  stringifyRequestViaWorker,
  parseCollection,
  stringifyCollection,
  stringifyFolder
} = require('@usebruno/filestore');
const { openApiToBruno } = require('@usebruno/converters');
const { resolveEnvironmentInheritance, buildQueryString, parseQueryParams } = require('@usebruno/common/utils');
const { writeFile, sanitizeName, getCollectionFormat, posixifyPath } = require('../utils/filesystem');
const { derefSpecObject, declaredSchemaNode, declaresKey, declaredKeysOf, declaredChild, declaredItems, declaresOnlyScalars, declaredScalarType, keyLeavesShapeOpen, itemsLeaveShapeOpen, otherAlternativeKeys } = require('../utils/openapi-schema');

const RESERVED_FOLDER_NAMES = ['node_modules', '.git', 'environments'];
const { getEnvVars } = require('../utils/collection');
const { getProcessEnvVars } = require('../store/process-env');
const { getCertsAndProxyConfig } = require('./network/cert-utils');
const { makeAxiosInstance } = require('./network/axios-instance');
const jsyaml = require('js-yaml');

/**
 * Detect if a string content is YAML (not JSON).
 * Attempts JSON.parse first for a definitive check rather than relying on heuristics.
 */
const isYamlContent = (content) => {
  if (!content || typeof content !== 'string') return false;
  try {
    JSON.parse(content);
    return false; // Valid JSON — not YAML
  } catch {
    // Not JSON — verify it's actually parseable as YAML and produces an object
    try {
      const result = jsyaml.load(content);
      return result && typeof result === 'object';
    } catch {
      return false;
    }
  }
};

/**
 * Pretty-print JSON content for readable diffs. YAML content is returned as-is.
 */
const prettyPrintSpec = (content) => {
  if (!content) return '';
  try {
    const parsed = JSON.parse(content);
    return JSON.stringify(parsed, null, 2);
  } catch {
    return content;
  }
};

/**
 * Generate an MD5 hash of a parsed OpenAPI spec for quick change detection.
 */
const generateSpecHash = (spec) => {
  if (!spec) return null;
  return crypto.createHash('md5').update(JSON.stringify(spec)).digest('hex');
};

/**
 * Validate that a target path is inside the collection directory.
 * Prevents path traversal attacks via ../../ in user-supplied paths.
 */
const isPathInsideCollection = (targetPath, collectionPath) => {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedCollection = path.resolve(collectionPath);
  return resolvedTarget.startsWith(resolvedCollection + path.sep) || resolvedTarget === resolvedCollection;
};

/**
 * Validate that a URL uses http or https scheme only.
 */
const isValidHttpUrl = (urlString) => {
  try {
    const url = new URL(urlString);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
};

const isLocalFilePath = (str) => !isValidHttpUrl(str) && typeof str === 'string' && str.length > 0;

const resolveSourceUrl = (collectionPath, sourceUrl) => {
  if (!sourceUrl || isValidHttpUrl(sourceUrl)) return sourceUrl;
  return path.resolve(collectionPath, sourceUrl);
};

/**
 * Get the directory where OpenAPI spec files are stored in AppData.
 */
const getSpecsDir = () => path.join(app.getPath('userData'), 'specs');

/**
 * Load the spec metadata file from AppData.
 * Returns an object mapping collectionPath → array of { filename, sourceUrl } entries.
 */
const loadSpecMetadata = () => {
  const metadataPath = path.join(getSpecsDir(), 'metadata.json');
  try {
    if (fs.existsSync(metadataPath)) {
      return JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    }
  } catch {
    // ignore parse errors, return empty
  }
  return {};
};

/**
 * Save the spec metadata file to AppData.
 */
const saveSpecMetadata = (metadata) => {
  const specsDir = getSpecsDir();
  fsExtra.ensureDirSync(specsDir);
  const metadataPath = path.join(specsDir, 'metadata.json');
  const tmpPath = metadataPath + '.tmp';
  fs.writeFileSync(tmpPath, JSON.stringify(metadata, null, 2), 'utf8');
  fs.renameSync(tmpPath, metadataPath);
};

/**
 * Get all spec entries for a collection.
 */
const getSpecEntriesForCollection = (collectionPath) => {
  return loadSpecMetadata()[collectionPath] || [];
};

/**
 * Get the spec entry for a specific sourceUrl within a collection.
 */
const getSpecEntryForUrl = (collectionPath) => {
  return getSpecEntriesForCollection(collectionPath)[0] || null;
};

/**
 * Parse a spec string (JSON or YAML) into an object.
 */
const parseSpec = (content) => {
  try {
    return JSON.parse(content);
  } catch {
    return jsyaml.load(content);
  }
};

/**
 * Validate that a parsed spec object is a valid OpenAPI 3.x document.
 * Swagger 2.0 is not supported — the converter only handles OpenAPI 3.x.
 * The spec picker in bruno-app (getOpenApiSpecError in OpenAPISyncTab/SpecSourcePicker/utils.js)
 * checks the same rules and a few stricter ones. Keep the two in sync.
 */
const isValidOpenApiSpec = (spec) => {
  if (!spec || typeof spec !== 'object') return false;
  if (spec.swagger) return false;
  if (spec.openapi && typeof spec.openapi === 'string' && spec.openapi.startsWith('3.')) {
    return spec.paths && typeof spec.paths === 'object';
  }
  return false;
};

/**
 * Fetch OpenAPI spec content from a remote URL or local file path.
 * Handles proxy/cert resolution for remote URLs.
 * Returns { content, spec } on success, or { error, errorCode? } on failure.
 */
const fetchSpecFromSource = async ({ collectionUid, collectionPath, sourceUrl, environmentContext = {} }) => {
  const { activeEnvironmentUid, environments = [], runtimeVariables = {}, globalEnvironmentVariables = {} } = environmentContext;

  if (!isValidHttpUrl(sourceUrl) && !isLocalFilePath(sourceUrl)) {
    return { error: 'Invalid source: only http/https URLs and local file paths are allowed' };
  }

  let content;

  if (isLocalFilePath(sourceUrl)) {
    const resolvedPath = collectionPath ? path.resolve(collectionPath, sourceUrl) : sourceUrl;
    if (!fs.existsSync(resolvedPath)) {
      return { error: `Spec file not found at: ${sourceUrl}`, errorCode: 'SOURCE_FILE_NOT_FOUND' };
    }
    content = fs.readFileSync(resolvedPath, 'utf8');
  } else {
    const cacheBustUrl = sourceUrl.includes('?')
      ? `${sourceUrl}&_=${Date.now()}`
      : `${sourceUrl}?_=${Date.now()}`;

    const environment = resolveEnvironmentInheritance({
      environments,
      targetEnvironment: _.find(environments, (e) => e.uid === activeEnvironmentUid)
    });
    const envVars = getEnvVars(environment);
    const processEnvVars = getProcessEnvVars(collectionUid);
    const { proxyMode, proxyConfig, httpsAgentRequestFields, interpolationOptions } = await getCertsAndProxyConfig({
      collectionUid,
      collection: { promptVariables: {} },
      request: {},
      envVars,
      runtimeVariables,
      processEnvVars,
      collectionPath,
      globalEnvironmentVariables
    });
    const axiosInstance = makeAxiosInstance({ proxyMode, proxyConfig, httpsAgentRequestFields, interpolationOptions });

    try {
      const response = await axiosInstance.get(cacheBustUrl, {
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache'
        },
        timeout: 30000,
        transformResponse: [(data) => data]
      });
      content = response.data;
    } catch (fetchErr) {
      if (fetchErr.response) {
        return { error: `Failed to fetch spec: ${fetchErr.response.status} ${fetchErr.response.statusText}` };
      }
      const reason = fetchErr.code || fetchErr.cause?.code || fetchErr.name || 'unknown';
      return { error: `Could not reach ${sourceUrl} (${reason})` };
    }
  }

  const spec = parseSpec(content);
  return { content, spec };
};

/**
 * Normalize a Bruno request URL down to a comparable path.
 * Strips template variables ({{baseUrl}}), protocol/host, query params,
 * converts {param} to :param, collapses slashes, removes trailing slash.
 */
const normalizeUrlPath = (urlStr) => {
  if (!urlStr) return '';
  return urlStr
    .replace(/\{\{[^}]+\}\}/g, '')
    .replace(/^https?:\/\/[^/]+/, '')
    .replace(/\?.*$/, '')
    .replace(/{([^}]+)}/g, ':$1')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
};

/**
 * Load bruno config from disk. Returns { format, brunoConfig, collectionRoot }.
 * collectionRoot is only set for yml format collections.
 */
const loadBrunoConfig = (collectionPath) => {
  const format = getCollectionFormat(collectionPath);
  let brunoConfig;
  let collectionRoot;

  if (format === 'yml') {
    const configFilePath = path.join(collectionPath, 'opencollection.yml');
    if (!fs.existsSync(configFilePath)) {
      throw new Error('opencollection.yml not found');
    }
    const content = fs.readFileSync(configFilePath, 'utf8');
    const parsed = parseCollection(content, { format });
    brunoConfig = parsed.brunoConfig;
    collectionRoot = parsed.collectionRoot;
  } else {
    const brunoJsonPath = path.join(collectionPath, 'bruno.json');
    if (!fs.existsSync(brunoJsonPath)) {
      throw new Error('bruno.json not found');
    }
    brunoConfig = JSON.parse(fs.readFileSync(brunoJsonPath, 'utf8'));
  }

  // Resolve relative openapi sourceUrls to absolute so all callers get consistent paths
  if (Array.isArray(brunoConfig?.openapi)) {
    brunoConfig.openapi = brunoConfig.openapi.map((entry) => ({
      ...entry,
      sourceUrl: resolveSourceUrl(collectionPath, entry.sourceUrl)
    }));
  }

  return { format, brunoConfig, collectionRoot };
};

/**
 * Save bruno config to disk (bruno.json or opencollection.yml).
 */
const saveBrunoConfig = async (collectionPath, format, brunoConfig, collectionRoot) => {
  // Convert absolute openapi sourceUrls back to collection-relative for git-shareability
  const configToSave = { ...brunoConfig };
  if (Array.isArray(configToSave?.openapi)) {
    configToSave.openapi = configToSave.openapi.map((entry) => ({
      ...entry,
      sourceUrl: (entry.sourceUrl && !isValidHttpUrl(entry.sourceUrl))
        ? posixifyPath(path.relative(collectionPath, entry.sourceUrl))
        : entry.sourceUrl
    }));
  }

  if (format === 'yml') {
    const content = await stringifyCollection(collectionRoot, configToSave, { format });
    await writeFile(path.join(collectionPath, 'opencollection.yml'), content);
  } else {
    const brunoJsonPath = path.join(collectionPath, 'bruno.json');
    await writeFile(brunoJsonPath, JSON.stringify(configToSave, null, 2));
  }
};

/**
 * Find a spec item in a Bruno collection tree by HTTP method and path.
 * Returns { item, folderName } or null.
 */
const findItemInCollection = (items, method, targetPath, currentFolderName = null) => {
  const normalizedTarget = normalizeUrlPath(targetPath);
  for (const item of items) {
    if (item.type === 'folder' && item.items) {
      const found = findItemInCollection(item.items, method, targetPath, item.name);
      if (found) return found;
    }
    if (item.request?.method?.toLowerCase() === method.toLowerCase()) {
      if (normalizeUrlPath(item.request.url) === normalizedTarget) {
        return { item, folderName: currentFolderName };
      }
    }
  }
  return null;
};

/**
 * Find an existing request file on disk by HTTP method and normalized path.
 * Scans .bru/.yml files in the collection directory recursively.
 * Returns { filePath, request, content, fileFormat } or null.
 */
const findRequestFilesOnDisk = (dirPath, method, urlPath) => {
  const found = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const file of fs.readdirSync(dir)) {
      const filePath = path.join(dir, file);
      let stats;
      try {
        stats = fs.statSync(filePath);
      } catch (err) {
        continue;
      }
      if (stats.isDirectory() && !RESERVED_FOLDER_NAMES.includes(file)) {
        walk(filePath);
        continue;
      }
      if (!(file.endsWith('.bru') || file.endsWith('.yml') || file.endsWith('.yaml'))) continue;
      if (file.startsWith('folder.') || file.startsWith('collection.')) continue;
      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const fileFormat = file.endsWith('.yml') || file.endsWith('.yaml') ? 'yml' : 'bru';
        const request = parseRequest(content, { format: fileFormat });
        if (request?.request) {
          const reqMethod = request.request.method?.toUpperCase();
          const reqPath = normalizeUrlPath(request.request.url);
          if (reqMethod === method && reqPath === urlPath) {
            found.push({ filePath, request, content, fileFormat });
          }
        }
      } catch (err) {
        // Skip files that can't be parsed
      }
    }
  };
  walk(dirPath);
  return found;
};

// The same METHOD + path can live in more than one file (user copies); the read
// helpers below return all of them so a sync updates every copy instead of only
// whichever one the directory walk hits first.
const findRequestFileOnDisk = (dirPath, method, urlPath) => findRequestFilesOnDisk(dirPath, method, urlPath)[0] || null;

/**
 * Pick a file path for a newly written request. An existing file that already
 * holds the same METHOD + path is reused (the merge overwrites it), but a file
 * named like ours that belongs to a DIFFERENT endpoint is never overwritten:
 * the new request gets a " (METHOD)" suffix instead.
 */
const requestFilePathFor = (dir, rawName, format, method, normalizedPath) => {
  const base = sanitizeName(rawName || 'request');
  const holdsSameEndpoint = (filePath) => {
    try {
      const fileFormat = /\.ya?ml$/i.test(filePath) ? 'yml' : 'bru';
      const parsed = parseRequest(fs.readFileSync(filePath, 'utf8'), { format: fileFormat });
      const req = parsed?.request;
      if (!req) return false;
      return req.method?.toUpperCase() === String(method).toUpperCase() && normalizeUrlPath(req.url) === normalizedPath;
    } catch (err) {
      return false;
    }
  };
  const usable = (filePath) => !fs.existsSync(filePath) || holdsSameEndpoint(filePath);

  const plain = path.join(dir, `${base}.${format}`);
  if (usable(plain)) return plain;

  const withMethod = path.join(dir, `${base} (${String(method).toUpperCase()}).${format}`);
  if (usable(withMethod)) return withMethod;

  for (let index = 2; index < 100; index += 1) {
    const numbered = path.join(dir, `${base} (${String(method).toUpperCase()} ${index}).${format}`);
    if (usable(numbered)) return numbered;
  }
  return plain;
};

/**
 * Undo journal for a sync run: remembers what each collection file looked like
 * before this run touched it, so a cancelled / timed-out sync can be rolled back
 * instead of leaving half-written requests behind.
 */
const createUndoJournal = () => {
  const entries = [];
  return {
    beforeWrite: (filePath) => {
      try {
        if (fs.existsSync(filePath)) {
          entries.push({ op: 'restore', filePath, content: fs.readFileSync(filePath, 'utf8') });
        } else {
          entries.push({ op: 'remove', filePath });
        }
      } catch (err) {
        console.warn('[OpenAPI Sync] journal skip:', filePath, err.message);
      }
    },
    beforeDelete: (filePath) => {
      try {
        if (fs.existsSync(filePath)) {
          entries.push({ op: 'restore', filePath, content: fs.readFileSync(filePath, 'utf8') });
        }
      } catch (err) {
        console.warn('[OpenAPI Sync] journal skip:', filePath, err.message);
      }
    },
    beforeMove: (from, to) => {
      entries.push({ op: 'move', from, to });
    },
    rollback: () => {
      let undone = 0;
      for (const entry of entries.slice().reverse()) {
        try {
          if (entry.op === 'restore') {
            fs.writeFileSync(entry.filePath, entry.content, 'utf8');
            undone += 1;
          } else if (entry.op === 'remove') {
            fs.rmSync(entry.filePath, { force: true });
            undone += 1;
          } else if (entry.op === 'move' && fs.existsSync(entry.to)) {
            fs.mkdirSync(path.dirname(entry.from), { recursive: true });
            fs.renameSync(entry.to, entry.from);
            undone += 1;
          }
        } catch (err) {
          console.warn('[OpenAPI Sync] rollback skip:', entry.filePath || entry.to, err.message);
        }
      }
      entries.length = 0;
      return undone;
    }
  };
};

/**
 * Save an OpenAPI spec file to AppData specs directory.
 * - Detects format (JSON/YAML) from the content and uses the correct file extension.
 * - Reuses an existing UUID filename if one exists for this sourceUrl, otherwise creates a new one.
 * - Updates metadata.json with the filename → sourceUrl mapping.
 *
 * @param {Object} params
 * @param {string} params.collectionPath - Path to the collection directory.
 * @param {string} params.content - The spec content string to save (JSON or YAML).
 * @param {string} params.sourceUrl - The source URL identifying which spec entry to update.
 */
const saveOpenApiSpecFile = async ({ collectionPath, content, sourceUrl }) => {
  const specsDir = getSpecsDir();
  await fsExtra.ensureDir(specsDir);

  const resolvedUrl = resolveSourceUrl(collectionPath, sourceUrl);
  const meta = loadSpecMetadata();
  const existingEntry = (meta[collectionPath] || [])[0];

  let filename;
  if (existingEntry) {
    // Reuse existing UUID filename
    filename = existingEntry.filename;
  } else {
    // Generate a new UUID filename based on content type
    const ext = isYamlContent(content) ? 'yaml' : 'json';
    filename = `${crypto.randomUUID()}.${ext}`;
  }

  // Always replace with a single entry (one spec per collection for now)
  meta[collectionPath] = [{ filename, sourceUrl: resolvedUrl }];
  saveSpecMetadata(meta);

  await writeFile(path.join(specsDir, filename), content);
};

/**
 * Save an OpenAPI spec file and update sync metadata (lastSyncDate, specHash) in brunoConfig.
 * Shared by both the IPC handler (connect flow) and the import flow. Returns the metadata it saved.
 */
const saveSpecAndUpdateMetadata = async ({ collectionPath, specContent }) => {
  const { format, brunoConfig, collectionRoot } = loadBrunoConfig(collectionPath);
  const sourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl;

  await saveOpenApiSpecFile({ collectionPath, content: specContent, sourceUrl });

  let parsedSpec;
  try {
    parsedSpec = JSON.parse(specContent);
  } catch {
    parsedSpec = jsyaml.load(specContent);
  }

  const specHash = generateSpecHash(parsedSpec);
  const lastSyncDate = new Date().toISOString();
  if (brunoConfig.openapi?.[0]) {
    brunoConfig.openapi[0] = { ...brunoConfig.openapi[0], lastSyncDate, specHash };
  };

  await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);
  return { lastSyncDate, specHash };
};

/**
 * Clean up stored spec files and metadata for a collection (called when a collection is removed).
 */
const cleanupSpecFilesForCollection = (collectionPath) => {
  const meta = loadSpecMetadata();
  const entries = meta[collectionPath] || [];
  for (const entry of entries) {
    const specPath = path.join(getSpecsDir(), entry.filename);
    if (fs.existsSync(specPath)) fs.unlinkSync(specPath);
  }
  if (entries.length > 0) {
    delete meta[collectionPath];
    saveSpecMetadata(meta);
  }
};

/**
 * Replace {{var}} tokens in a JSON string with placeholder strings so the
 * result can be passed to JSON.parse without syntax errors.
 *
 * A token is emitted with a position-tagged sentinel so unmasking is
 * unambiguous and never disturbs surrounding JSON syntax:
 *   - inside a string value -> bare   `<prefix>_S_<idx>` (stays in the string)
 *   - as a bare JSON value   -> quoted `"<prefix>_V_<idx>"` (valid JSON value)
 * The S/V tag lets unmask strip exactly the quotes it added for V tokens while
 * leaving the surrounding string delimiters of S tokens intact. The sentinel is
 * wrapped in a Unicode private-use delimiter (U+E000) that cannot realistically
 * appear in a request body, so it never collides with real text and survives
 * JSON.parse/stringify unescaped. Sentinels are transient — they only exist
 * between mask and unmask, never on disk.
 *
 * Returns { masked, vars } where vars is the ordered list of original tokens.
 */
// U+E000 (private use area) delimiter — effectively un-typeable in a real body.
const SENTINEL = String.fromCharCode(0xe000);
const maskJsonInterpolations = (str, prefix = 'BRUNO_VAR') => {
  const vars = [];
  let out = '';
  let inString = false;
  let i = 0;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '"') {
      // Count preceding backslashes: an even count means this quote is not
      // escaped (handles string values ending in a literal backslash, e.g. "C:\\").
      let backslashes = 0;
      let j = i - 1;
      while (j >= 0 && str[j] === '\\') {
        backslashes++; j--;
      }
      if (backslashes % 2 === 0) inString = !inString;
      out += ch;
      i++;
      continue;
    }
    if (ch === '{' && str[i + 1] === '{') {
      const end = str.indexOf('}}', i + 2);
      if (end !== -1) {
        const token = str.slice(i, end + 2);
        const idx = vars.length;
        vars.push(token);
        out += inString
          ? `${SENTINEL}${prefix}_S_${idx}${SENTINEL}`
          : `"${SENTINEL}${prefix}_V_${idx}${SENTINEL}"`;
        i = end + 2;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { masked: out, vars };
};

/**
 * Replace placeholders injected by maskJsonInterpolations back with the
 * original {{var}} tokens.
 *
 * Value-position (V) sentinels are matched WITH the quotes mask added and
 * restored to a bare {{var}}. In-string (S) sentinels are matched bare so the
 * string's own delimiters are left untouched. The S/V tag prevents the unmask
 * from ever consuming a real JSON string quote.
 */
const unmaskJsonInterpolations = (str, vars, prefix = 'BRUNO_VAR') => {
  const restore = (n, m) => (vars[Number(n)] !== undefined ? vars[Number(n)] : m);
  return str
    .replace(new RegExp(`"${SENTINEL}${prefix}_V_(\\d+)${SENTINEL}"`, 'g'), (m, n) => restore(n, m))
    .replace(new RegExp(`${SENTINEL}${prefix}_S_(\\d+)${SENTINEL}`, 'g'), (m, n) => restore(n, m));
};

// ---------------------------------------------------------------------------
// JSON value merge helpers
// ---------------------------------------------------------------------------

const setOwn = (target, key, value) => Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });

const operationAt = (spec, pathKey, operationKey) => {
  const pathItem = derefSpecObject(spec, spec.paths[pathKey]);
  const operation = isPlainObject(pathItem) ? pathItem[operationKey] : undefined;
  return isPlainObject(operation) ? operation : undefined;
};

const declaredBodyOf = (spec, method, endpointPath) => {
  if (!isPlainObject(spec) || !isPlainObject(spec.paths)) return undefined;
  const target = normalizeUrlPath(endpointPath);
  const operationKey = String(method).toLowerCase();
  const matches = (pathKey) => normalizeUrlPath(pathKey) === target && operationAt(spec, pathKey, operationKey) !== undefined;
  const templatePath = String(endpointPath).replace(/:([^/]+)/g, '{$1}');
  const pathKey = Object.hasOwn(spec.paths, templatePath) && matches(templatePath) ? templatePath : Object.keys(spec.paths).find(matches);
  if (pathKey === undefined) return undefined;
  const requestBody = derefSpecObject(spec, operationAt(spec, pathKey, operationKey).requestBody);
  const media = isPlainObject(requestBody) && isPlainObject(requestBody.content) ? Object.values(requestBody.content)[0] : undefined;
  return isPlainObject(media) ? declaredSchemaNode(spec, [media.schema]) : undefined;
};

const withoutUndeclaredFields = (userVal, declared, shapeOpen = false) => {
  if (shapeOpen) return userVal;
  if (Array.isArray(userVal)) return itemsLeaveShapeOpen(declared) ? userVal : userVal.map((item) => withoutUndeclaredFields(item, declaredItems(declared)));
  if (!isPlainObject(userVal) || declaredKeysOf(declared).length === 0) return userVal;
  const out = {};
  for (const key of Object.keys(userVal)) {
    if (declaresKey(declared, key)) setOwn(out, key, withoutUndeclaredFields(userVal[key], declaredChild(declared, key), keyLeavesShapeOpen(declared, key)));
  }
  return out;
};

/**
 * Recursively merge a user JSON value with a spec JSON value.
 *
 * Rules (when preserveValues=true):
 *   - Open:   a property whose schema offers a choice of shapes (more than one non-null oneOf/anyOf
 *             alternative, also through allOf or a single non-null alternative that offers one) and
 *             has no type, properties or example of its own, behind its $ref or in its allOf parts,
 *             or an item of an array without example whose items offer such a choice (shapeOpen),
 *             keeps the user value as written, also where the spec template lacks it.
 *   - Object: walk spec keys; keep user value when present, use spec default otherwise,
 *             except for a key that only another oneOf/anyOf alternative declares than the
 *             one the user object is written for (matched by discriminator, otherwise the
 *             only alternative declaring the most of its keys).
 *             Keys present in user but absent in spec are dropped, unless the body schema
 *             (declared) declares them, in any oneOf/anyOf/allOf alternative.
 *             An empty spec object (a free-form map, or a composed schema the converter leaves
 *             as {}) keeps the user object; when the schema declares properties for it, only
 *             those are kept.
 *   - Array:  if user array is empty, return spec template, or the user array when its items
 *             offer such a choice and the array has no example.
 *             Otherwise re-shape each user element against the first spec element as template.
 *   - Scalar: keep user value unless it is undefined.
 *
 * When preserveValues=false the spec value is returned as-is.
 */
const mergeJsonValues = (userVal, specVal, preserveValues = true, declared, shapeOpen = false) => {
  if (!preserveValues) return specVal;
  if (shapeOpen) return userVal;
  // Scalar kinds are not interchangeable (an integer field cannot keep ""): when both
  // sides are plain scalars of different types the spec's typed example wins. Object /
  // array shapes stay with the user — the schema may be a union, and jsonTypeChanged
  // owns that decision. `null` means "type unknown" and never counts as a change.
  // A masked {{variable}} is an opaque placeholder whose type is unknown (the masker
  // turns a bare {{var}} into a string), so it must never be replaced by the spec's
  // typed example.
  const isInterpolation = (value) => typeof value === 'string' && value.includes(SENTINEL);
  const userType = jsonValueType(userVal);
  const specType = jsonValueType(specVal);
  if (!isInterpolation(userVal) && !isInterpolation(specVal) && SCALAR_TYPES.has(userType)) {
    if (SCALAR_TYPES.has(specType) && userType !== specType) {
      return specVal;
    }
    // The spec's example is null but its schema pins a scalar type: follow the schema,
    // using the same default example the generator would emit.
    if (specType === 'null') {
      const declaredType = declaredScalarType(declared);
      if (declaredType !== undefined && declaredType !== userType) {
        return defaultScalarExample(declaredType);
      }
    }
  }
  if (isPlainObject(specVal) && isPlainObject(userVal)) {
    if (Object.keys(specVal).length === 0) return withoutUndeclaredFields(userVal, declared);
    const otherBranchKeys = otherAlternativeKeys(declared, userVal);
    const out = {};
    for (const key of Object.keys(specVal)) {
      if (Object.hasOwn(userVal, key)) setOwn(out, key, mergeJsonValues(userVal[key], specVal[key], preserveValues, declaredChild(declared, key), keyLeavesShapeOpen(declared, key)));
      else if (!otherBranchKeys.has(key)) setOwn(out, key, specVal[key]);
    }
    for (const key of Object.keys(userVal)) {
      if (!Object.hasOwn(specVal, key) && declaresKey(declared, key)) setOwn(out, key, withoutUndeclaredFields(userVal[key], declaredChild(declared, key), keyLeavesShapeOpen(declared, key)));
    }
    return out;
  }
  if (Array.isArray(specVal) && Array.isArray(userVal)) {
    const itemsOpen = itemsLeaveShapeOpen(declared);
    if (userVal.length === 0) return itemsOpen ? userVal : specVal;
    const template = specVal.length > 0 ? specVal[0] : undefined;
    if (template === undefined) return userVal;
    const declaredItem = declaredItems(declared);
    return userVal.map((el) => mergeJsonValues(el, template, preserveValues, declaredItem, itemsOpen));
  }
  return userVal === undefined ? specVal : userVal;
};

/**
 * Merge a user request body (mode=json) with a spec request body.
 *
 * Uses disjoint mask prefixes (BRU_U / BRU_S) so user and spec {{var}}
 * tokens never collide.  Falls back to the verbatim user body when the user
 * JSON is unparseable (e.g. contains a work-in-progress template), and keeps
 * the user JSON as it is when the spec body has no JSON template (no schema).
 */
const mergeJsonBody = (userBody, specBody, preserveValues = true, declared) => {
  if (!preserveValues || !userBody?.json) return specBody;
  if (!specBody?.json) return { ...specBody, mode: 'json', json: userBody.json };
  try {
    const u = maskJsonInterpolations(userBody.json, 'BRU_U');
    const s = maskJsonInterpolations(specBody.json, 'BRU_S');
    const merged = mergeJsonValues(JSON.parse(u.masked), JSON.parse(s.masked), preserveValues, declared);
    let json = JSON.stringify(merged, null, 2);
    json = unmaskJsonInterpolations(json, u.vars, 'BRU_U');
    json = unmaskJsonInterpolations(json, s.vars, 'BRU_S');
    return { ...specBody, mode: 'json', json };
  } catch (e) {
    console.warn('[openapi-sync] mergeJsonBody fallback to verbatim user body:', e.message);
    return { ...userBody };
  }
};

const MULTIPART_FIELD_TYPES = ['text', 'file'];

const mergeFieldEntry = (specEntry, userEntry, previousEntry) => {
  const enabled = userEntry.enabled ?? specEntry.enabled;
  const typeDiffers = MULTIPART_FIELD_TYPES.includes(specEntry.type) && MULTIPART_FIELD_TYPES.includes(userEntry.type) && userEntry.type !== specEntry.type;
  const description = specEntry.description || userEntry.description;
  const notes = {
    ...(description !== undefined ? { description } : {}),
    ...(userEntry.annotations !== undefined ? { annotations: userEntry.annotations } : {})
  };
  if (typeDiffers && previousEntry !== undefined && previousEntry.type !== specEntry.type) return { ...specEntry, enabled, ...notes };
  return {
    ...specEntry,
    ...(typeDiffers ? { type: userEntry.type } : {}),
    value: userEntry.value,
    enabled,
    ...(userEntry.contentType !== undefined ? { contentType: userEntry.contentType } : {}),
    ...notes
  };
};

/**
 * Merge a spec-defined list of {name,value,enabled,...} entries with the user's
 * entries. Each spec entry pairs with a user entry of the same key (`keyOf`, the
 * name by default) and value first (an enum choice keeps its `enabled`), then with
 * another one of the same key, an enabled one first (while the key is still an
 * enum, not with a value the spec dropped). Unless the key is an enum in the spec,
 * a disabled same-value entry yields to an enabled entry of the same key. A pair
 * keeps the user's value, `enabled`, `contentType` and annotations, and the user's
 * description when the spec has none. An enum value the user does not have yet
 * comes in disabled while the user still has that param. A multipart field takes
 * the spec entry only when the spec switched it between text and file. The spec
 * defines membership: other user entries are dropped, except a form field whose
 * name the body schema declares (declared) though the spec list leaves it out.
 */
const mergeFieldListPreserving = (specItems, existingItems, preserveValues = true, previousItems, { keyOf = (entry) => entry.name, declared } = {}) => {
  if (!preserveValues) return specItems || [];
  const spec = (specItems || []).filter(isPlainObject);
  const existing = (existingItems || []).filter(isPlainObject);
  const previous = previousItems && previousItems.filter(isPlainObject);
  const sameEntry = (a, b) => keyOf(a) === keyOf(b) && _.isEqual(a.value, b.value);
  const countOf = (list, key) => list.filter((entry) => keyOf(entry) === key).length;
  const isEnumInSpec = (key) => countOf(spec, key) > 1;
  const isEnumLike = (key) => isEnumInSpec(key) || (previous !== undefined && countOf(previous, key) > 1);
  const hasEnabledEntry = (key) => existing.some((entry) => keyOf(entry) === key && entry.enabled);
  const droppedEnumValue = (entry) => previous !== undefined && previous.some((p) => sameEntry(p, entry)) && !spec.some((s) => sameEntry(s, entry));
  const pairs = new Map();
  const used = new Set();
  const pair = (index, entry) => {
    pairs.set(index, entry);
    used.add(entry);
  };
  spec.forEach((specEntry, index) => {
    const key = keyOf(specEntry);
    const sameValue = existing.find((entry) => !used.has(entry) && sameEntry(entry, specEntry) && (entry.enabled || isEnumInSpec(key) || !hasEnabledEntry(key)));
    if (sameValue) pair(index, sameValue);
  });
  spec.forEach((specEntry, index) => {
    if (pairs.has(index)) return;
    const key = keyOf(specEntry);
    const candidates = existing.filter((entry) => !used.has(entry) && keyOf(entry) === key && !(isEnumInSpec(key) && droppedEnumValue(entry)));
    const next = candidates.find((entry) => entry.enabled) || candidates[0];
    if (next) pair(index, next);
  });
  const specKeys = new Set(spec.map(keyOf));
  const kept = existing.filter((entry) => !used.has(entry) && !specKeys.has(keyOf(entry)) && declaresKey(declared, keyOf(entry)));
  const userKeys = new Set([...used].map(keyOf));
  const merged = spec.map((specEntry, index) => {
    const userEntry = pairs.get(index);
    const key = keyOf(specEntry);
    if (!userEntry) return isEnumLike(key) && userKeys.has(key) ? { ...specEntry, enabled: false } : specEntry;
    return mergeFieldEntry(specEntry, userEntry, previous && previous.find((entry) => keyOf(entry) === key));
  });
  return [...merged, ...kept];
};

const previousListIn = (previous, key) => previous && (previous[key] || []);

const paramKey = (param) => `${param.type === 'path' ? 'path' : 'query'} ${param.name}`;

const urlWithQueryParams = (url, params, userUrl) => {
  if (typeof url !== 'string') return url;
  const base = url.split('?')[0];
  const written = typeof userUrl === 'string' && userUrl.includes('?') ? parseQueryParams(userUrl.slice(userUrl.indexOf('?') + 1)) : [];
  const query = buildQueryString(params.filter((param) => param.enabled && param.type === 'query').map((param) => {
    const index = written.findIndex((entry) => entry.name === param.name && (entry.value ?? '') === (param.value ?? ''));
    return index === -1 ? param : written.splice(index, 1)[0];
  }));
  return query ? `${base}?${query}` : base;
};

const headerKey = (header) => String(header.name).toLowerCase();

/**
 * Merge auth field-by-field for the active mode, mirroring the JSON-body merge:
 *   - same mode -> additive merge: take the spec's field set as the base, then
 *     let the user's values win on shared fields AND keep the user's own fields
 *     (so spec-introduced auth fields appear, user values + credentials survive).
 *   - different mode -> spec wins (the mode change is surfaced by detection).
 *   - none/inherit -> nothing to preserve, keep spec.
 *
 * Deliberate deviation from the body merge: we do NOT delete user fields that the
 * spec lacks. The OpenAPI securityScheme is sparse and does not express user
 * credentials (clientId/secret/token/username/password/PKCE/etc.), so removing
 * "spec-dropped" auth fields would wipe real user data. Field removals therefore
 * only take effect when preserve is OFF (full spec overwrite).
 */
const mergeAuth = (userAuth, specAuth, preserveValues = true) => {
  if (!preserveValues) return specAuth;
  const userMode = userAuth?.mode || 'none';
  const specMode = specAuth?.mode || 'none';
  if (userMode !== specMode) return specAuth;
  if (specMode === 'none' || specMode === 'inherit') return specAuth;
  const userSub = userAuth?.[specMode];
  if (userSub == null) return specAuth; // null or undefined -> nothing to preserve, keep spec
  const specSub = specAuth?.[specMode] || {};
  // spec fields as base + user fields/values on top (user wins on overlap).
  // New object so the merged result never aliases the caller's stored request.
  return { ...specAuth, [specMode]: { ...specSub, ...userSub } };
};

const RAW_BODY_MODES = ['xml', 'text', 'sparql'];

const comparableText = (text) => text.replace(/\r\n|\r/g, '\n').trim();

const mergeRawBody = (userBody, specBody, mode, previousSpecBody) => {
  const userText = userBody[mode];
  if (typeof userText !== 'string') return userText ? { ...userBody } : { ...userBody, [mode]: specBody[mode] };
  const previousText = previousSpecBody.mode === mode ? previousSpecBody[mode] : undefined;
  if (!userText.trim() || (typeof previousText === 'string' && comparableText(previousText) === comparableText(userText))) {
    return { ...userBody, [mode]: specBody[mode] };
  }
  return { ...userBody };
};

/**
 * Merge a request body: same mode -> field-level merge per mode; different mode
 * -> spec wins. With the previous spec's body, an empty or unedited raw body
 * (xml, text, sparql) follows the spec; otherwise raw modes keep the user's body
 * verbatim.
 */
const mergeBody = (userBody, specBody, preserveValues = true, previousSpecBody, declared) => {
  if (!preserveValues || !userBody || !specBody) return specBody;
  const specMode = specBody.mode || 'none';
  const userMode = userBody.mode || 'none';
  if (specMode !== userMode) return specBody;
  if (specMode === 'json') return mergeJsonBody(userBody, specBody, preserveValues, declared);
  if (specMode === 'formUrlEncoded' || specMode === 'multipartForm') {
    const fields = mergeFieldListPreserving(specBody[specMode], userBody[specMode], preserveValues, previousListIn(previousSpecBody, specMode), { declared });
    return { ...specBody, [specMode]: fields };
  }
  // graphql stores a nested { query, variables } object — keep the user's, but
  // fall back to the spec's when the user body has none, and clone so the merged
  // result never aliases the caller's stored request.
  if (specMode === 'graphql') return { ...userBody, graphql: { ...(userBody.graphql || specBody.graphql) } };
  if (previousSpecBody !== undefined && RAW_BODY_MODES.includes(specMode)) return mergeRawBody(userBody, specBody, specMode, previousSpecBody);
  // without the previous spec body, raw modes (xml / text / sparql) keep the user's string payload; a shallow copy is safe
  return { ...userBody };
};

/**
 * Merge spec params/headers with existing user values.
 * Matches by name + value to correctly handle enum-expanded params (multiple entries with same name).
 * Only preserves the user's enabled state; values come from the spec.
 */
const mergeWithUserValues = (specItems, existingItems) => {
  return (specItems || []).map((specItem) => {
    const existing = (existingItems || []).find(
      (e) => e.name === specItem.name && e.value === specItem.value
    );
    return existing ? { ...specItem, enabled: existing.enabled } : specItem;
  });
};

/**
 * Merge a spec item into an existing request, preserving collection-specific data
 * (tests, scripts, assertions) and user values for matching params/headers.
 *
 * fullReset: true = spec replaces entire request section (reset mode)
 *            false = only override url/body/auth from spec (sync mode); with
 *            preserveValues the url keeps the spec path and its query string is
 *            rebuilt from the enabled query params
 */
const mergeSpecIntoRequest = (existingRequest, specItem, { fullReset = false, preserveValues = true, previousSpecItem, declaredBody } = {}) => {
  // The request name follows the spec, unless the user renamed the request: when
  // its current name no longer matches the previous spec's name, the user's name
  // wins (same idea as "an unedited value follows the spec").
  const previousName = previousSpecItem && previousSpecItem.name;
  const userRenamed = Boolean(previousName && existingRequest.name && existingRequest.name !== previousName);
  const nameFields = !userRenamed && specItem.name ? { name: specItem.name } : {};

  if (fullReset) {
    const mergedParams = mergeWithUserValues(specItem.request.params, existingRequest.request?.params);
    const mergedHeaders = mergeWithUserValues(specItem.request.headers, existingRequest.request?.headers);
    return {
      ...existingRequest,
      ...nameFields,
      request: {
        ...existingRequest.request,
        url: specItem.request.url,
        method: specItem.request.method,
        body: specItem.request.body,
        auth: specItem.request.auth,
        docs: specItem.request.docs,
        params: mergedParams || [],
        headers: mergedHeaders || []
      }
    };
  }

  // Sync mode: reconcile structure to the spec while preserving the user's values.
  const previousRequest = previousSpecItem && (previousSpecItem.request || {});
  const params = mergeFieldListPreserving(specItem.request.params, existingRequest.request?.params, preserveValues, previousListIn(previousRequest, 'params'), { keyOf: paramKey });
  return {
    ...existingRequest,
    ...nameFields,
    request: {
      ...existingRequest.request,
      url: preserveValues ? urlWithQueryParams(specItem.request.url, params, existingRequest.request?.url) : specItem.request.url,
      body: mergeBody(existingRequest.request?.body, specItem.request.body, preserveValues, previousRequest && (previousRequest.body || {}), declaredBody),
      auth: mergeAuth(existingRequest.request?.auth, specItem.request.auth, preserveValues),
      params,
      headers: mergeFieldListPreserving(specItem.request.headers, existingRequest.request?.headers, preserveValues, previousListIn(previousRequest, 'headers'), { keyOf: headerKey })
    }
  };
};

/**
 * Ensure a tag-based folder exists in the collection directory.
 * Creates the folder and its folder.bru/folder.yml file if missing.
 * Returns the resolved target folder path (falls back to collectionPath on reserved/traversal names).
 */
const ensureTagFolder = async (collectionPath, folderName, format) => {
  const safeFolderName = sanitizeName(folderName);
  if (RESERVED_FOLDER_NAMES.some((r) => r.toLowerCase() === safeFolderName.toLowerCase())) {
    console.warn(`[OpenAPI Sync] Tag "${folderName}" sanitizes to reserved folder name "${safeFolderName}", placing requests in collection root`);
    return collectionPath;
  }
  const targetFolder = path.join(collectionPath, safeFolderName);
  if (!isPathInsideCollection(targetFolder, collectionPath)) {
    console.error(`[OpenAPI Sync] Path traversal blocked in folder name: ${folderName}`);
    return collectionPath;
  }
  if (!fs.existsSync(targetFolder)) {
    fs.mkdirSync(targetFolder, { recursive: true });
    const folderBruPath = path.join(targetFolder, `folder.${format}`);
    const folderContent = await stringifyFolder({ meta: { name: safeFolderName }, request: { auth: { mode: 'inherit' } } }, { format });
    await writeFile(folderBruPath, folderContent);
  }
  return targetFolder;
};

/**
 * Resolve the base directory requests should be written into.
 * `relTarget` is a collection-relative path (e.g. "workflow-service"). Empty -> collection root.
 * Creates the folder (and its folder file) when missing.
 */
const ensureTargetBase = async (collectionPath, relTarget, format) => {
  if (!relTarget) return collectionPath;
  const clean = String(relTarget).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return collectionPath;
  const target = path.join(collectionPath, clean);
  if (!isPathInsideCollection(target, collectionPath)) {
    throw new Error(`Invalid target folder: ${relTarget}`);
  }
  if (!fs.existsSync(target)) {
    fs.mkdirSync(target, { recursive: true });
    const name = clean.split('/').filter(Boolean).pop();
    const folderContent = await stringifyFolder({ meta: { name }, request: { auth: { mode: 'inherit' } } }, { format });
    await writeFile(path.join(target, `folder.${format}`), folderContent);
  }
  return target;
};

/**
 * Flatten a Bruno collection's items into a Map keyed by endpoint ID (METHOD:normalizedPath).
 * Each value includes the original item plus the parent folderName.
 */
const buildSpecItemsMap = (collectionItems) => {
  const map = new Map();
  const flatten = (items, parentFolder = null) => {
    for (const item of items) {
      if (item.type === 'folder' && item.items) {
        flatten(item.items, item.name);
      } else if (item.request) {
        const method = item.request.method?.toUpperCase() || 'GET';
        const urlPath = normalizeUrlPath(item.request.url);
        const id = `${method}:${urlPath}`;
        map.set(id, { ...item, folderName: parentFolder });
      }
    }
  };
  flatten(collectionItems);
  return map;
};

/**
 * Recursively extracts all key paths from a parsed JSON value (dot-notation).
 * Used to compare JSON body structure/schema without comparing values.
 */
const extractJsonKeys = (obj, prefix = '') => {
  const keys = [];
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const key of Object.keys(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;
      keys.push(fullKey);
      keys.push(...extractJsonKeys(obj[key], fullKey));
    }
  } else if (Array.isArray(obj) && obj.length > 0) {
    // Only inspect first element (spec arrays always have one template item)
    keys.push(...extractJsonKeys(obj[0], `${prefix}[]`));
  }
  return keys;
};

const SCALAR_TYPES = new Set(['string', 'number', 'boolean']);

const jsonValueType = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
};

/**
 * Map of "dotted path -> JSON type of that node" for a body example. Used to notice
 * a field whose type changed (string -> number) even though its key did not: the
 * generator always fills typed examples, so the type is visible in the values.
 * Arrays are inspected through their first element, like extractJsonKeys.
 */
const jsonLeafTypes = (value, prefix = '') => {
  const types = new Map();
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      types.set(path, jsonValueType(value[key]));
      const childPrefix = path;
      if (isPlainObject(value[key])) {
        for (const [childPath, childType] of jsonLeafTypes(value[key], childPrefix)) {
          types.set(childPath, childType);
        }
      } else if (Array.isArray(value[key]) && value[key].length > 0) {
        const itemPath = `${childPrefix}[]`;
        types.set(itemPath, jsonValueType(value[key][0]));
        if (isPlainObject(value[key][0]) || Array.isArray(value[key][0])) {
          for (const [childPath, childType] of jsonLeafTypes(value[key][0], itemPath)) {
            types.set(childPath, childType);
          }
        }
      }
    }
  } else if (Array.isArray(value) && value.length > 0) {
    const itemPath = `${prefix}[]`;
    types.set(itemPath, jsonValueType(value[0]));
    if (isPlainObject(value[0]) || Array.isArray(value[0])) {
      for (const [childPath, childType] of jsonLeafTypes(value[0], itemPath)) {
        types.set(childPath, childType);
      }
    }
  }
  return types;
};

/**
 * Walk a dotted body path ("address.city", "tags[]") down the declared schema node.
 * Returns undefined when the schema does not describe that path.
 */
const declaredNodeAtPath = (node, path) => {
  let current = node;
  for (const segment of String(path).split('.')) {
    let name = segment;
    let arrays = 0;
    while (name.endsWith('[]')) {
      arrays += 1;
      name = name.slice(0, -2);
    }
    if (name) {
      current = declaredChild(current, name);
    }
    for (let index = 0; index < arrays; index += 1) {
      current = declaredItems(current);
    }
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
};

// Example value for a scalar JSON type, mirroring what the generator emits ("" / 0 / false).
const defaultScalarExample = (type) => {
  if (type === 'number') return 0;
  if (type === 'boolean') return false;
  return '';
};

const jsonTypeChanged = (userVal, specVal, declared) => {
  if (userVal === null || userVal === undefined) return false;
  const userHasStructure = isPlainObject(userVal) || Array.isArray(userVal);
  if (userHasStructure && declaresOnlyScalars(declared)) return true;
  if (isPlainObject(specVal)) return !isPlainObject(userVal) || Object.keys(specVal).some((key) => Object.hasOwn(userVal, key) && jsonTypeChanged(userVal[key], specVal[key], declaredChild(declared, key)));
  if (Array.isArray(specVal)) return !Array.isArray(userVal) || (specVal.length > 0 && userVal.some((item) => jsonTypeChanged(item, specVal[0], declaredItems(declared))));
  return userHasStructure && declared === undefined;
};

/**
 * Compare two Bruno-format requests field-by-field.
 * Returns { hasDiff, changes } where changes is an array of human-readable strings.
 * With keptBySync, actualRequest is the user's request, and body content that a sync
 * with Preserve values keeps is not a change: a field the body schema (declaredBody)
 * declares, a free-form object, another oneOf branch, or JSON whose spec body has no
 * schema. A field type the user changed still is.
 */
const compareRequestFields = (specRequest, actualRequest, { keptBySync = false, declaredBody } = {}) => {
  // Compare parameters by name:type pairs (catches query<->path type changes)
  const specParamKeys = (specRequest.params || []).map((p) => `${p.name}:${p.type || 'query'}`).sort();
  const actualParamKeys = (actualRequest.params || []).map((p) => `${p.name}:${p.type || 'query'}`).sort();

  // Compare headers (by name)
  const specHeaderNames = (specRequest.headers || []).map((h) => h.name).sort();
  const actualHeaderNames = (actualRequest.headers || []).map((h) => h.name).sort();

  // Check for differences
  const paramsDiff = JSON.stringify(specParamKeys) !== JSON.stringify(actualParamKeys);
  const headersDiff = JSON.stringify(specHeaderNames) !== JSON.stringify(actualHeaderNames);

  // Check body mode difference
  const specBodyMode = specRequest.body?.mode || 'none';
  const actualBodyMode = actualRequest.body?.mode || 'none';
  const bodyDiff = specBodyMode !== actualBodyMode;

  // Check auth mode difference
  const specAuthMode = specRequest.auth?.mode || 'none';
  const actualAuthMode = actualRequest.auth?.mode || 'none';
  const authDiff = specAuthMode !== actualAuthMode;

  // Check form field names when body modes match and mode is form-based
  let formFieldsDiff = false;
  let specFormFieldNames = [];
  let actualFormFieldNames = [];
  if (!bodyDiff && (specBodyMode === 'formUrlEncoded' || specBodyMode === 'multipartForm')) {
    const specFields = specRequest.body?.[specBodyMode] || [];
    const actualFields = (actualRequest.body?.[specBodyMode] || []).filter((field) => !(keptBySync && !specFields.some((f) => f.name === field.name) && declaresKey(declaredBody, field.name)));
    if (specBodyMode === 'multipartForm') {
      specFormFieldNames = specFields.map((f) => `${f.name}:${f.type || 'text'}`).sort();
      actualFormFieldNames = actualFields.map((f) => `${f.name}:${f.type || 'text'}`).sort();
    } else {
      specFormFieldNames = specFields.map((f) => f.name).sort();
      actualFormFieldNames = actualFields.map((f) => f.name).sort();
    }
    formFieldsDiff = JSON.stringify(specFormFieldNames) !== JSON.stringify(actualFormFieldNames);
  }

  // Check JSON body structure when both sides use json mode
  let jsonBodyDiff = false;
  // Fields whose value type changed (string -> number, scalar -> object, ...).
  let jsonTypeDiffs = [];
  if (!bodyDiff && specBodyMode === 'json') {
    try {
      const specJson = specRequest.body?.json ? JSON.parse(specRequest.body.json) : null;
      const actualJson = actualRequest.body?.json ? JSON.parse(actualRequest.body.json) : null;
      if (specJson !== null && actualJson !== null) {
        const expectedJson = keptBySync ? mergeJsonValues(actualJson, specJson, true, declaredBody) : specJson;
        const expectedKeys = extractJsonKeys(expectedJson).sort();
        const actualKeys = extractJsonKeys(actualJson).sort();
        // Compare against the spec itself: in drift mode `expectedJson` already
        // carries the user's values, which would hide a type mismatch.
        // A null example means "no sample value"; when the schema still pins a scalar
        // type, compare against that type instead of giving up. Both sides are resolved
        // with the same schema, so an unchanged null example never looks like a change.
        const resolveNullTypes = (types) => {
          if (!declaredBody) return types;
          for (const [path, type] of types) {
            if (type !== 'null') continue;
            const declaredType = declaredScalarType(declaredNodeAtPath(declaredBody, path));
            if (declaredType !== undefined) {
              types.set(path, declaredType);
            }
          }
          return types;
        };
        const expectedTypes = resolveNullTypes(jsonLeafTypes(specJson));
        const actualTypes = resolveNullTypes(jsonLeafTypes(actualJson));
        // Only scalar kinds are reported here: object/array shape drift is jsonTypeChanged's
        // job (it knows the declared schema), and a null example means "type unknown" —
        // flagging it would mark the endpoint modified on every sync without being able
        // to apply anything.
        jsonTypeDiffs = [...expectedTypes.entries()]
          .filter(([path, type]) => {
            const actualType = actualTypes.get(path);
            return actualTypes.has(path)
              && actualType !== type
              && SCALAR_TYPES.has(type)
              && SCALAR_TYPES.has(actualType);
          })
          .map(([path]) => path);
        jsonBodyDiff = JSON.stringify(expectedKeys) !== JSON.stringify(actualKeys)
          || (keptBySync && jsonTypeChanged(actualJson, specJson, declaredBody))
          || jsonTypeDiffs.length > 0;
      } else if ((specJson === null) !== (actualJson === null)) {
        jsonBodyDiff = !(keptBySync && specJson === null);
      }
    } catch (e) {
      // Malformed JSON — skip structural comparison
    }
  }

  const hasDiff = paramsDiff || headersDiff || bodyDiff || authDiff || formFieldsDiff || jsonBodyDiff;

  const changes = [];
  if (hasDiff) {
    if (paramsDiff) {
      const addedParams = actualParamKeys.filter((p) => !specParamKeys.includes(p));
      const removedParams = specParamKeys.filter((p) => !actualParamKeys.includes(p));
      if (addedParams.length) changes.push(`+${addedParams.length} params`);
      if (removedParams.length) changes.push(`-${removedParams.length} params`);
    }
    if (headersDiff) {
      const addedHeaders = actualHeaderNames.filter((h) => !specHeaderNames.includes(h));
      const removedHeaders = specHeaderNames.filter((h) => !actualHeaderNames.includes(h));
      if (addedHeaders.length) changes.push(`+${addedHeaders.length} headers`);
      if (removedHeaders.length) changes.push(`-${removedHeaders.length} headers`);
    }
    if (bodyDiff) changes.push(`body: ${actualBodyMode}`);
    if (authDiff) changes.push(`auth: ${actualAuthMode}`);
    if (formFieldsDiff) {
      const addedFields = actualFormFieldNames.filter((f) => !specFormFieldNames.includes(f));
      const removedFields = specFormFieldNames.filter((f) => !actualFormFieldNames.includes(f));
      if (addedFields.length) changes.push(`+${addedFields.length} form fields`);
      if (removedFields.length) changes.push(`-${removedFields.length} form fields`);
    }
    if (jsonBodyDiff) {
      changes.push(jsonTypeDiffs.length > 0 ? `body field types: ${jsonTypeDiffs.join(', ')}` : 'body schema');
    }
  }

  return { hasDiff, changes };
};

const collectionRootAuth = (collectionPath) => {
  const format = getCollectionFormat(collectionPath);
  const rootPath = path.join(collectionPath, format === 'yml' ? 'opencollection.yml' : 'collection.bru');
  if (!fs.existsSync(rootPath)) return { mode: 'none' };
  const parsed = parseCollection(fs.readFileSync(rootPath, 'utf8'), { format });
  return (format === 'yml' ? parsed?.collectionRoot : parsed)?.request?.auth ?? { mode: 'none' };
};

const specConversionOptions = (brunoConfig, collectionPath) => {
  const syncConfig = brunoConfig?.openapi?.[0];
  return {
    groupBy: syncConfig?.groupBy || 'tags',
    authPlacement: syncConfig?.authPlacement,
    requestNameSource: syncConfig?.requestNameSource,
    ...(syncConfig?.authPlacement === 'collection' && collectionPath && { collectionAuth: collectionRootAuth(collectionPath) })
  };
};

const storedSpecPathFor = (collectionPath, brunoConfig) => {
  const sourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl;
  const specEntry = sourceUrl ? getSpecEntryForUrl(collectionPath) : null;
  const specPath = specEntry ? path.join(getSpecsDir(), specEntry.filename) : null;
  return specPath && fs.existsSync(specPath) ? specPath : null;
};

/**
 * Load the stored spec for a collection and convert it to Bruno collection format.
 * Throws if no stored spec file exists.
 */
const loadStoredSpecCollection = (collectionPath, brunoConfig) => {
  const specPath = storedSpecPathFor(collectionPath, brunoConfig);

  if (!specPath) {
    throw new Error('No stored spec file found. Please sync with remote spec first.');
  }

  const specRaw = fs.readFileSync(specPath, 'utf8');
  const storedSpec = parseSpec(specRaw);
  return openApiToBruno(storedSpec, specConversionOptions(brunoConfig, collectionPath));
};

const loadStoredSpecIfAny = (collectionPath, brunoConfig) => {
  try {
    const specPath = storedSpecPathFor(collectionPath, brunoConfig);
    if (!specPath) return null;
    const storedSpec = parseSpec(fs.readFileSync(specPath, 'utf8'));
    if (isPlainObject(storedSpec)) return storedSpec;
    console.warn(`[OpenAPI Sync] The stored spec ${specPath} is not an object, continuing without it`);
  } catch (err) {
    console.warn('[OpenAPI Sync] Could not load the stored spec, continuing without it:', err);
  }
  return null;
};

const storedSpecCollectionOf = (storedSpec, groupBy) => {
  if (!storedSpec) return null;
  try {
    return openApiToBruno(storedSpec, { groupBy });
  } catch (err) {
    console.warn('[OpenAPI Sync] Could not convert the stored spec, continuing without it:', err);
    return null;
  }
};

const EMPTY_SPEC_ITEM = { request: { body: {} } };

const previousSpecItemFor = (storedCollection, method, endpointPath) =>
  findItemInCollection(storedCollection?.items || [], method, endpointPath)?.item || EMPTY_SPEC_ITEM;

const mergeOptionsFor = (collectionPath, brunoConfig, newSpec, { preserveValues, groupBy }) => {
  const storedSpec = preserveValues && newSpec ? loadStoredSpecIfAny(collectionPath, brunoConfig) : null;
  const storedCollection = _.once(() => storedSpecCollectionOf(storedSpec, groupBy));
  return (method, endpointPath) => ({
    preserveValues,
    previousSpecItem: previousSpecItemFor(storedCollection(), method, endpointPath),
    declaredBody: declaredBodyOf(newSpec, method, endpointPath)
  });
};

const registerOpenAPISyncIpc = (mainWindow) => {
  // ---- Project sync job control -------------------------------------------------
  // One long-running bind/compare/apply job at a time. The renderer holds the
  // loading overlay until the job reports back, and can cancel it; a hard 180s
  // budget in the main process guarantees the job cannot outlive the overlay.
  const PROJECT_SYNC_TIMEOUT_MS = 180000;
  const syncJobs = new Map(); // jobId -> { cancelled, startedAt, timers: Set }

  const createSyncJob = (jobId) => {
    const job = { cancelled: false, startedAt: Date.now(), timers: new Set() };
    syncJobs.set(jobId, job);
    // Hard budget: whatever the step is doing, the job flips to cancelled and its
    // child process (java generator) is killed once 180s have passed.
    const deadline = setTimeout(() => {
      job.cancelled = true;
      job.timedOut = true;
      if (job.child) {
        try {
          job.child.kill('SIGKILL');
        } catch (e) {
          /* already gone */
        }
      }
    }, PROJECT_SYNC_TIMEOUT_MS);
    job.timers.add(deadline);
    return job;
  };

  const finishSyncJob = (jobId) => {
    const job = syncJobs.get(jobId);
    if (job) {
      job.timers.forEach((t) => clearTimeout(t));
      job.timers.clear();
      syncJobs.delete(jobId);
    }
    return job;
  };

  const isCancelled = (job) => Boolean(job && job.cancelled);

  const assertNotCancelled = (job) => {
    if (isCancelled(job)) {
      const error = new Error(job.timedOut ? 'Sync timed out' : 'Sync cancelled');
      error.cancelled = true;
      error.timedOut = Boolean(job.timedOut);
      throw error;
    }
  };

  ipcMain.handle('renderer:cancel-project-sync', (event, { jobId }) => {
    const job = syncJobs.get(jobId);
    if (!job) {
      return { cancelled: false };
    }
    job.cancelled = true;
    job.timers.forEach((t) => clearTimeout(t));
    job.timers.clear();
    if (job.child) {
      try {
        job.child.kill('SIGKILL');
      } catch (e) {
        /* already gone */
      }
    }
    return { cancelled: true };
  });

  ipcMain.handle('renderer:check-openapi-updates', async (event, {
    collectionUid, collectionPath, sourceUrl, storedSpecHash, environmentContext
  }) => {
    try {
      const result = await fetchSpecFromSource({ collectionUid, collectionPath, sourceUrl, environmentContext });
      if (result.error) {
        return { hasUpdates: false, error: result.error, errorCode: result.errorCode };
      }
      const remoteSpecHash = generateSpecHash(result.spec);
      return { hasUpdates: storedSpecHash !== remoteSpecHash, remoteSpecHash };
    } catch (error) {
      console.error('[OpenAPI Sync] Lightweight check error:', error.message);
      return { hasUpdates: false, error: error.message };
    }
  });

  ipcMain.handle('renderer:compare-openapi-specs', async (event, {
    collectionUid, collectionPath, sourceUrl, environmentContext, jobId
  }) => {
    const job = jobId ? createSyncJob(jobId) : null;
    try {
      // Compare two OpenAPI specs by converting both to Bruno format and using field-level comparison.
      // This ensures specDrift uses the same comparison sensitivity as collectionDrift/remoteDrift.
      const compareSpecs = (oldSpec, newSpec, conversionOptions) => {
        // Convert both specs to Bruno collection format
        const oldBruno = oldSpec ? openApiToBruno(oldSpec, conversionOptions) : { items: [] };
        const newBruno = newSpec ? openApiToBruno(newSpec, conversionOptions) : { items: [] };

        // Build endpoint maps keyed by METHOD:normalizedPath
        const oldItems = buildSpecItemsMap(oldBruno.items || []);
        const newItems = buildSpecItemsMap(newBruno.items || []);

        const added = [];
        const removed = [];
        const modified = [];
        const unchanged = [];

        for (const [id, newItem] of newItems) {
          assertNotCancelled(job);
          const colonIndex = id.indexOf(':');
          const method = id.substring(0, colonIndex);
          const urlPath = id.substring(colonIndex + 1);

          if (!oldItems.has(id)) {
            added.push({ id, method, path: urlPath, name: newItem.name });
          } else {
            const oldItem = oldItems.get(id);
            // The declared schema of the NEW spec lets a null example still be typed.
            const { hasDiff, changes } = compareRequestFields(oldItem.request, newItem.request, {
              declaredBody: declaredBodyOf(newSpec, method, urlPath)
            });
            // A renamed endpoint (summary / operationId) counts as a change too: the
            // request name has to follow the spec, and the merge decides whether the
            // user renamed it themselves.
            const nameChanged = (oldItem.name || '') !== (newItem.name || '');
            if (nameChanged) {
              changes.push('name');
            }
            if (hasDiff || nameChanged) {
              modified.push({ id, method, path: urlPath, name: newItem.name, changes: changes.join(', ') });
            } else {
              unchanged.push({ id, method, path: urlPath, name: newItem.name });
            }
          }
        }

        for (const [id] of oldItems) {
          assertNotCancelled(job);
          if (!newItems.has(id)) {
            const colonIndex = id.indexOf(':');
            const method = id.substring(0, colonIndex);
            const urlPath = id.substring(colonIndex + 1);
            const oldItem = oldItems.get(id);
            removed.push({ id, method, path: urlPath, name: oldItem.name });
          }
        }

        // Compare metadata (title, version, description)
        const oldTitle = oldSpec?.info?.title || null;
        const newTitle = newSpec?.info?.title || null;
        const titleChanged = oldTitle !== newTitle;

        const oldVersion = oldSpec?.info?.version || null;
        const newVersion = newSpec?.info?.version || null;
        const versionChanged = oldVersion !== newVersion;

        const oldDescription = oldSpec?.info?.description || null;
        const newDescription = newSpec?.info?.description || null;
        const descriptionChanged = oldDescription !== newDescription;

        const metadataChanged = titleChanged || versionChanged || descriptionChanged;

        return {
          added,
          removed,
          modified,
          unchanged,
          // Metadata changes
          titleChanged,
          storedTitle: oldTitle,
          newTitle,
          versionChanged,
          storedVersion: oldVersion,
          newVersion,
          descriptionChanged,
          storedDescription: oldDescription,
          newDescription,
          metadataChanged,
          hasChanges: added.length > 0 || removed.length > 0 || modified.length > 0 || metadataChanged
        };
      };

      const specEntry = getSpecEntryForUrl(collectionPath);
      const storedSpecPath = specEntry ? path.join(getSpecsDir(), specEntry.filename) : null;

      let storedSpec = null;
      let storedContent = '';
      const storedSpecMissing = !storedSpecPath || !fs.existsSync(storedSpecPath);
      if (!storedSpecMissing) {
        storedContent = fs.readFileSync(storedSpecPath, 'utf8');
        storedSpec = parseSpec(storedContent);
      }

      const fetchResult = await fetchSpecFromSource({ collectionUid, collectionPath, sourceUrl, environmentContext });
      if (fetchResult.error) {
        return {
          isValid: false,
          error: fetchResult.error,
          errorCode: fetchResult.errorCode,
          storedSpec,
          storedSpecMissing
        };
      }

      const newSpecContent = fetchResult.content;
      const newSpec = fetchResult.spec;

      if (!isValidOpenApiSpec(newSpec)) {
        const error = newSpec?.swagger
          ? 'Swagger 2.0 is not supported. Please convert your spec to OpenAPI 3.x.'
          : 'The source does not contain a valid OpenAPI 3.x specification';
        return {
          isValid: false,
          error,
          added: [],
          removed: [],
          unchanged: [],
          hasChanges: false
        };
      }

      // Check for title/name changes
      const storedTitle = storedSpec?.info?.title || null;
      const newTitle = newSpec?.info?.title || null;
      const titleChanged = storedSpec && storedTitle && newTitle && storedTitle !== newTitle;

      // Generate hashes for quick change detection
      const storedSpecHash = generateSpecHash(storedSpec);
      const remoteSpecHash = generateSpecHash(newSpec);
      const hasRemoteChanges = storedSpecHash !== remoteSpecHash;

      // Read the conversion options from brunoConfig for consistent spec conversion
      let conversionOptions = specConversionOptions(null);
      try {
        const { brunoConfig } = loadBrunoConfig(collectionPath);
        conversionOptions = specConversionOptions(brunoConfig, collectionPath);
      } catch (e) {
        // Keep the defaults if brunoConfig is not available
      }

      const diff = compareSpecs(storedSpec, newSpec, conversionOptions);

      // Detect remote spec format and determine correct filename
      const remoteIsYaml = isYamlContent(newSpecContent);
      const correctSpecFilename = remoteIsYaml ? 'openapi.yaml' : 'openapi.json';

      // Generate unified diff for text diff view
      const { createTwoFilesPatch } = require('diff');
      const prettyStored = prettyPrintSpec(storedContent);
      const prettyNew = prettyPrintSpec(newSpecContent);
      const totalLines = Math.max(
        prettyStored.split('\n').length,
        prettyNew.split('\n').length
      );
      const unifiedDiff = createTwoFilesPatch(
        correctSpecFilename, correctSpecFilename,
        prettyStored, prettyNew,
        'Current Spec', 'New Spec',
        { context: totalLines }
      );

      return {
        ...diff,
        isValid: true,
        storedSpec,
        newSpec,
        newSpecContent,
        specFilename: correctSpecFilename,
        // Hash comparison for quick change detection
        hasRemoteChanges,
        storedSpecHash,
        remoteSpecHash,
        storedSpecMissing,
        // Metadata
        titleChanged,
        storedTitle,
        newTitle,
        // Text diff
        unifiedDiff
      };
    } catch (error) {
      if (error.cancelled) {
        console.warn('[OpenAPI Sync] compare stopped:', error.message);
        return { cancelled: true, timedOut: Boolean(error.timedOut), error: error.message };
      }
      console.error('Error comparing OpenAPI specs:', error);
      throw error;
    } finally {
      if (jobId) {
        finishSyncJob(jobId);
      }
    }
  });

  // Collection Drift Detection - compare stored spec (converted to bru) vs actual .bru files
  ipcMain.handle('renderer:get-collection-drift', async (event, { collectionPath, compareSpec }) => {
    try {
      let brunoConfig;
      try {
        ({ brunoConfig } = loadBrunoConfig(collectionPath));
      } catch (err) {
        return { error: err.message };
      }

      // Load spec to compare against — use compareSpec if provided, otherwise read stored spec from disk
      let specToCompare;

      if (compareSpec) {
        specToCompare = compareSpec;
      } else {
        const driftSourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl;
        const driftSpecEntry = driftSourceUrl ? getSpecEntryForUrl(collectionPath) : null;
        const storedSpecPath = driftSpecEntry ? path.join(getSpecsDir(), driftSpecEntry.filename) : null;

        if (!storedSpecPath || !fs.existsSync(storedSpecPath)) {
          return {
            error: null,
            noStoredSpec: true,
            inSync: [],
            modified: [],
            edited: [],
            localOnly: [],
            missing: [],
            specEndpointCount: 0,
            collectionEndpointCount: 0
          };
        }

        const storedContent = fs.readFileSync(storedSpecPath, 'utf8');
        specToCompare = parseSpec(storedContent);
      }

      // Convert spec to Bruno collection format
      const specAsCollection = openApiToBruno(specToCompare, specConversionOptions(brunoConfig, collectionPath));

      // Build map of expected items by endpoint ID (method:path)
      const specItems = buildSpecItemsMap(specAsCollection.items || []);

      // Scan and parse collection endpoints from disk
      const scanCollectionFiles = (dirPath, relativePath = '') => {
        const files = [];
        if (!fs.existsSync(dirPath)) return files;
        const entries = fs.readdirSync(dirPath);
        for (const entry of entries) {
          const fullPath = path.join(dirPath, entry);
          const relPath = relativePath ? path.join(relativePath, entry) : entry;
          if (RESERVED_FOLDER_NAMES.includes(entry)) continue;
          const stats = fs.statSync(fullPath);
          if (stats.isDirectory()) {
            files.push(...scanCollectionFiles(fullPath, relPath));
          } else if ((entry.endsWith('.bru') || entry.endsWith('.yml') || entry.endsWith('.yaml'))
            && !entry.startsWith('folder.') && !entry.startsWith('collection.') && !entry.startsWith('opencollection.')) {
            files.push({ fullPath, relativePath: relPath });
          }
        }
        return files;
      };

      const collectionFiles = scanCollectionFiles(collectionPath);
      const collectionEndpoints = [];
      for (const { fullPath, relativePath } of collectionFiles) {
        try {
          const content = fs.readFileSync(fullPath, 'utf8');
          const fileFormat = fullPath.endsWith('.yml') || fullPath.endsWith('.yaml') ? 'yml' : 'bru';
          const parsed = parseRequest(content, { format: fileFormat });
          if (!parsed?.request) continue;
          collectionEndpoints.push({
            fullPath,
            relativePath,
            request: parsed.request,
            name: parsed.meta?.name || parsed.name || path.basename(fullPath)
          });
        } catch (err) {
          console.error(`[Collection Drift] Error parsing ${fullPath}:`, err.message);
        }
      }

      // Compare each collection endpoint against spec
      const result = {
        inSync: [],
        modified: [],
        edited: [],
        localOnly: [],
        missing: []
      };

      const foundEndpointIds = new Set();

      for (const { fullPath, relativePath, request: actualRequest, name: itemName } of collectionEndpoints) {
        const method = actualRequest.method?.toUpperCase() || 'GET';
        const urlPath = normalizeUrlPath(actualRequest.url);
        const id = `${method}:${urlPath}`;

        foundEndpointIds.add(id);

        const specItem = specItems.get(id);
        if (!specItem) {
          // Endpoint exists in collection but not in spec
          result.localOnly.push({
            id,
            method,
            path: urlPath,
            filePath: relativePath,
            pathname: fullPath,
            name: itemName
          });
        } else {
          // Compare key fields to detect drift. Against the stored spec, modified leaves out what a Preserve values sync keeps, and edited keeps every change for the conflict check
          const anyChange = compareRequestFields(specItem.request, actualRequest);
          const { hasDiff, changes } = compareSpec ? anyChange : compareRequestFields(specItem.request, actualRequest, { keptBySync: true, declaredBody: declaredBodyOf(specToCompare, method, urlPath) });

          if (anyChange.hasDiff || hasDiff) {
            result.edited.push({ id, method, path: urlPath, filePath: relativePath, pathname: fullPath, name: itemName });
          }
          if (hasDiff) {
            result.modified.push({
              id,
              method,
              path: urlPath,
              filePath: relativePath,
              pathname: fullPath,
              name: itemName,
              changes: changes.join(', '),
              actualRequest: { request: actualRequest },
              specItem
            });
          } else {
            result.inSync.push({
              id,
              method,
              path: urlPath,
              filePath: relativePath,
              pathname: fullPath,
              name: itemName
            });
          }
        }
      }

      // Find endpoints in spec but missing from collection
      for (const [id, specItem] of specItems) {
        if (!foundEndpointIds.has(id)) {
          // Split only on first colon to preserve :param in paths
          const colonIndex = id.indexOf(':');
          const method = id.substring(0, colonIndex);
          const urlPath = id.substring(colonIndex + 1);
          result.missing.push({
            id,
            method,
            path: urlPath,
            name: specItem.name || specItem.request?.url || id
          });
        }
      }

      return {
        error: null,
        noStoredSpec: false,
        ...result,
        specEndpointCount: specItems.size,
        collectionEndpointCount: collectionEndpoints.length
      };
    } catch (error) {
      console.error('Error getting collection drift:', error);
      throw error;
    }
  });

  // Get endpoint diff data for visual comparison (spec vs collection)
  ipcMain.handle('renderer:get-endpoint-diff-data', async (event, { collectionPath, endpointId, newSpec, preserveValues = true }) => {
    try {
      let brunoConfig;
      try {
        ({ brunoConfig } = loadBrunoConfig(collectionPath));
      } catch (err) {
        return { error: err.message };
      }

      // Parse endpoint ID (format: "METHOD:path")
      const [method, ...pathParts] = endpointId.split(':');
      const endpointPath = pathParts.join(':'); // Rejoin in case path contains ':'

      // Get spec to use (new spec if provided, otherwise stored spec)
      let specToUse = newSpec;
      if (!specToUse) {
        const diffSourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl;
        const diffSpecEntry = diffSourceUrl ? getSpecEntryForUrl(collectionPath) : null;
        const storedSpecPath = diffSpecEntry ? path.join(getSpecsDir(), diffSpecEntry.filename) : null;
        if (storedSpecPath && fs.existsSync(storedSpecPath)) {
          const content = fs.readFileSync(storedSpecPath, 'utf8');
          specToUse = parseSpec(content);
        }
      }

      if (!specToUse) {
        return { error: 'No spec available' };
      }

      // Convert spec to Bruno collection format
      const conversionOptions = specConversionOptions(brunoConfig, collectionPath);
      const { groupBy } = conversionOptions;
      const specAsCollection = openApiToBruno(specToUse, conversionOptions);

      // Find the spec item for this endpoint
      const specItem = findItemInCollection(specAsCollection.items || [], method, endpointPath)?.item || null;

      // Find the actual collection file for this endpoint
      const actualFile = findRequestFileOnDisk(collectionPath, method.toUpperCase(), endpointPath);
      const actualRequest = actualFile?.request || null;

      // Transform to visual diff format (matching what VisualDiffViewer rendering components expect)
      // Components like VisualDiffUrlBar, VisualDiffParams, etc. read from data.request.*
      const transformToVisualFormat = (item) => {
        if (!item) return null;
        const req = item.request || item;
        // Strip query string from URL - params are shown in the separate Parameters section
        const urlWithoutQuery = (req.url || '').split('?')[0];

        // Normalize params/headers to only include fields relevant for comparison.
        // Different sources (openApiToBruno vs parseRequest) include different metadata
        // fields (uid, description) which cause false positives in isEqual comparisons.
        const normalizeParams = (params) => (params || []).map((p) => ({
          name: p.name,
          value: p.value,
          enabled: p.enabled !== false,
          type: p.type
        }));
        const normalizeHeaders = (headers) => (headers || []).map((h) => ({
          name: h.name,
          value: h.value,
          enabled: h.enabled !== false
        }));

        return {
          name: item.name || item.meta?.name,
          type: item.type,
          request: {
            method: req.method,
            url: urlWithoutQuery,
            params: normalizeParams(req.params),
            headers: normalizeHeaders(req.headers),
            body: req.body || {},
            auth: req.auth || {},
            vars: item.vars || req.vars || {},
            assertions: item.assertions || req.assertions || [],
            script: item.script || req.script || {},
            tests: item.tests || req.tests || '',
            docs: item.docs || req.docs || ''
          }
        };
      };

      // EXPECTED column = what sync will actually produce. For an endpoint that
      // already exists in the collection, that's the merged result (user values +
      // structural changes), not the raw spec. New endpoints (no actualRequest)
      // have nothing to preserve, so show the spec as-is.
      // NOTE: actualRequest is the full parsed item (has a .request property),
      // matching the shape that mergeSpecIntoRequest expects as its first argument.
      let specItemForDisplay = specItem;
      if (specItem && actualRequest) {
        const mergeOptionsOf = mergeOptionsFor(collectionPath, brunoConfig, specToUse, { preserveValues, groupBy });
        const merged = mergeSpecIntoRequest(actualRequest, specItem, mergeOptionsOf(method, endpointPath));
        specItemForDisplay = { ...specItem, request: merged.request };
      }

      return {
        error: null,
        // oldData = current collection state, newData = expected from sync
        oldData: transformToVisualFormat(actualRequest),
        newData: transformToVisualFormat(specItemForDisplay)
      };
    } catch (error) {
      console.error('Error getting endpoint diff data:', error);
      return { error: error.message };
    }
  });

  // Sync modes: 'spec-only' | 'reset' | 'sync' (default)
  ipcMain.handle('renderer:apply-openapi-sync', async (event, { collectionPath, addNewRequests, removeDeletedRequests, diff, localOnlyToRemove = [], driftedToReset = [], mode = 'sync', endpointDecisions = {}, preserveValues = true, targetFolder, jobId }) => {
    const job = jobId ? createSyncJob(jobId) : null;
    // Remembers every file this run touches so a cancel / timeout can undo it.
    const journal = createUndoJournal();
    const writeTracked = async (filePath, content) => {
      journal.beforeWrite(filePath);
      await writeFile(filePath, content);
    };
    try {
      const { format, brunoConfig, collectionRoot } = loadBrunoConfig(collectionPath);
      const sourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl;
      // Where new requests should land: explicit param, else the project binding's target, else collection root.
      const effectiveTarget = (typeof targetFolder === 'string' && targetFolder.trim())
        ? targetFolder.trim()
        : (readProjectBinding(collectionPath)?.target || '');
      const baseDir = await ensureTargetBase(collectionPath, effectiveTarget, format);

      // Mode: spec-only - Just save the spec, don't touch collection
      if (mode === 'spec-only') {
        if (diff.newSpec && typeof diff.newSpec === 'object') {
          const specContent = diff.newSpecContent || JSON.stringify(diff.newSpec, null, 2);
          await saveOpenApiSpecFile({ collectionPath, content: specContent, sourceUrl });
        }

        // Update sync metadata
        if (brunoConfig.openapi?.[0]) {
          brunoConfig.openapi[0] = {
            ...brunoConfig.openapi[0],
            lastSyncDate: new Date().toISOString(),
            specHash: generateSpecHash(diff.newSpec)
          };
        }

        await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);

        return { success: true, mode: 'spec-only' };
      }

      // Mode: reset - Save spec and reset all endpoints to spec (preserve tests/scripts)
      if (mode === 'reset' && diff.newSpec) {
        const conversionOptions = specConversionOptions(brunoConfig, collectionPath);
        const { groupBy } = conversionOptions;
        const newCollection = openApiToBruno(diff.newSpec, conversionOptions);

        // Build map of spec items by endpoint ID
        const specItemsMap = buildSpecItemsMap(newCollection.items || []);

        // Find and update existing .bru files
        const findAndResetRequest = async (dirPath) => {
          if (!fs.existsSync(dirPath)) return;

          const files = fs.readdirSync(dirPath);
          for (const file of files) {
            const filePath = path.join(dirPath, file);
            const stats = fs.statSync(filePath);

            if (stats.isDirectory() && !RESERVED_FOLDER_NAMES.includes(file)) {
              await findAndResetRequest(filePath);
            } else if ((file.endsWith('.bru') || file.endsWith('.yml') || file.endsWith('.yaml'))
              && !file.startsWith('folder.') && !file.startsWith('collection.')) {
              try {
                const content = fs.readFileSync(filePath, 'utf8');
                const fileFormat = file.endsWith('.yml') || file.endsWith('.yaml') ? 'yml' : 'bru';
                const existingRequest = parseRequest(content, { format: fileFormat });

                if (existingRequest?.request) {
                  const method = existingRequest.request.method?.toUpperCase() || 'GET';
                  const urlPath = normalizeUrlPath(existingRequest.request.url);
                  const id = `${method}:${urlPath}`;

                  const specItem = specItemsMap.get(id);
                  if (specItem) {
                    const mergedRequest = mergeSpecIntoRequest(existingRequest, specItem, { fullReset: true });
                    const newContent = await stringifyRequestViaWorker(mergedRequest, { format: fileFormat });
                    await writeTracked(filePath, newContent);

                    // Mark as processed
                    specItemsMap.delete(id);
                  }
                }
              } catch (err) {
                console.error(`Error resetting file ${filePath}:`, err);
              }
            }
          }
        };

        await findAndResetRequest(collectionPath);

        // Create missing endpoints from spec
        for (const [specId, specItem] of specItemsMap) {
          assertNotCancelled(job);
          const colonIndex = specId.indexOf(':');
          const endpoint = { method: specId.substring(0, colonIndex), path: specId.substring(colonIndex + 1) };
          await createRequestFile(endpoint, specItem, specItem.folderName);
        }

        // Save spec in original format
        const specContent = diff.newSpecContent || JSON.stringify(diff.newSpec, null, 2);
        await saveOpenApiSpecFile({ collectionPath, content: specContent, sourceUrl });

        // Update sync metadata
        if (brunoConfig.openapi?.[0]) {
          brunoConfig.openapi[0] = {
            ...brunoConfig.openapi[0],
            lastSyncDate: new Date().toISOString(),
            specHash: generateSpecHash(diff.newSpec)
          };
        }

        await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);

        try {
          await writeFieldDocsIntoRequests(collectionPath, diff.newSpec, journal);
        } catch (e) {
          console.warn('[Field docs] reset mode:', e && e.message);
        }

        return { success: true, mode: 'reset' };
      }

      // Mode: sync (default) — compute shared values once
      const conversionOptions = specConversionOptions(brunoConfig, collectionPath);
      const { groupBy } = conversionOptions;
      let newCollection;
      if (diff.newSpec) {
        try {
          newCollection = openApiToBruno(diff.newSpec, conversionOptions);
        } catch (err) {
          console.error('[OpenAPI Sync] Error converting spec:', err);
        }
      }
      const mergeOptionsOf = mergeOptionsFor(collectionPath, brunoConfig, diff.newSpec, { preserveValues, groupBy });
      const syncExistingFile = async (existingFile, newItem, endpoint) => {
        const mergedRequest = mergeSpecIntoRequest(existingFile.request, newItem, mergeOptionsOf(endpoint.method, endpoint.path));
        const content = await stringifyRequestViaWorker(mergedRequest, { format: existingFile.fileFormat });
        await writeTracked(existingFile.filePath, content);
      };

      // Write a brand-new request file for a spec item (also used to rebuild an
      // endpoint whose file the user deleted). Never overwrites another endpoint's file.
      const createRequestFile = async (endpoint, newItem, folderName) => {
        let requestDir = baseDir;
        if (folderName && groupBy === 'tags') {
          requestDir = await ensureTagFolder(baseDir, folderName, format);
        }
        const filePath = requestFilePathFor(
          requestDir,
          newItem.name || path.basename(newItem.filename || '', `.${format}`),
          format,
          endpoint.method,
          normalizeUrlPath(endpoint.path)
        );
        const requestContent = await stringifyRequestViaWorker(newItem, { format });
        await writeTracked(filePath, requestContent);
        return filePath;
      };

      // Remove endpoints before adding new ones to avoid filename collisions
      // (e.g., when a path is renamed but the summary stays the same, both generate the same filename)
      if (removeDeletedRequests && diff.removed?.length > 0) {
        const findAndRemoveRequest = (dirPath) => {
          if (!fs.existsSync(dirPath)) return;

          const files = fs.readdirSync(dirPath);
          for (const file of files) {
            const filePath = path.join(dirPath, file);
            const stats = fs.statSync(filePath);

            if (stats.isDirectory() && !RESERVED_FOLDER_NAMES.includes(file)) {
              findAndRemoveRequest(filePath);
            } else if ((file.endsWith('.bru') || file.endsWith('.yml') || file.endsWith('.yaml'))
              && !file.startsWith('folder.') && !file.startsWith('collection.')) {
              try {
                const content = fs.readFileSync(filePath, 'utf8');
                const request = parseRequest(content, { format: file.endsWith('.yml') || file.endsWith('.yaml') ? 'yml' : 'bru' });

                if (request?.request) {
                  const method = request.request.method?.toUpperCase();
                  const url = normalizeUrlPath(request.request.url);

                  if (!isPathInsideCollection(filePath, collectionPath)) {
                    console.error(`[OpenAPI Sync] Path traversal blocked: ${filePath}`);
                  } else {
                    for (const removed of diff.removed) {
                      const removedPath = normalizeUrlPath(removed.path);
                      if (method === removed.method.toUpperCase() && url === removedPath) {
                        journal.beforeDelete(filePath);
                        fs.unlinkSync(filePath);
                        break;
                      }
                    }
                  }
                }
              } catch (err) {
                console.error(`Error parsing file ${filePath}:`, err);
              }
            }
          }
        };

        findAndRemoveRequest(collectionPath);
      }

      // Remove local-only endpoints (endpoints in collection but not in spec)
      // Verify file content before deleting — the file may have been modified by the user
      // between the drift scan and sync execution, making the pre-computed filePath stale.
      if (localOnlyToRemove?.length > 0) {
        for (const endpoint of localOnlyToRemove) {
          assertNotCancelled(job);
          if (endpoint.filePath) {
            const fullPath = path.resolve(collectionPath, endpoint.filePath);
            if (!isPathInsideCollection(fullPath, collectionPath)) {
              console.error(`[OpenAPI Sync] Path traversal blocked in localOnlyToRemove: ${endpoint.filePath}`);
              continue;
            }
            if (fs.existsSync(fullPath)) {
              try {
                const fileFormat = fullPath.endsWith('.yml') || fullPath.endsWith('.yaml') ? 'yml' : 'bru';
                const content = fs.readFileSync(fullPath, 'utf8');
                const parsed = parseRequest(content, { format: fileFormat });
                if (parsed?.request) {
                  const fileMethod = parsed.request.method?.toUpperCase();
                  const fileUrlPath = normalizeUrlPath(parsed.request.url);
                  if (fileMethod === endpoint.method && fileUrlPath === endpoint.path) {
                    journal.beforeDelete(fullPath);
                    fs.unlinkSync(fullPath);
                  }
                }
              } catch (err) {
                console.error(`[OpenAPI Sync] Error verifying file before removal ${endpoint.filePath}:`, err);
              }
            }
          }
        }
      }

      if (addNewRequests && diff.added?.length > 0 && newCollection) {
        for (const endpoint of diff.added) {
          assertNotCancelled(job);
          const normalizedPath = normalizeUrlPath(endpoint.path);
          const result = findItemInCollection(newCollection.items, endpoint.method, endpoint.path);
          const newItem = result?.item;

          if (newItem) {
            // The endpoint may already be on disk (previous sync, user copy): merge
            // into every file that holds this METHOD + path instead of duplicating.
            const existingFiles = findRequestFilesOnDisk(collectionPath, endpoint.method.toUpperCase(), normalizedPath);

            if (existingFiles.length > 0) {
              for (const existingFile of existingFiles) {
                await syncExistingFile(existingFile, newItem, endpoint);
              }
            } else {
              await createRequestFile(endpoint, newItem, result.folderName);
            }
          }
        }
      }

      // Handle modified endpoints with conflict resolutions
      // endpointDecisions: { endpointId: 'keep-mine' | 'accept-incoming' }
      // Only apply changes for endpoints marked as 'accept-incoming' or not in decisions (default: apply)
      if (diff.modified?.length > 0 && newCollection) {
        for (const endpoint of diff.modified) {
          assertNotCancelled(job);
          // Check if user chose to keep their version
          const endpointId = endpoint.id || `${endpoint.method.toUpperCase()}:${normalizeUrlPath(endpoint.path)}`;
          const decision = endpointDecisions[endpointId];
          if (decision === 'keep-mine') {
            continue;
          }

          // Apply incoming changes for this endpoint
          const normalizedPath = normalizeUrlPath(endpoint.path);
          const result = findItemInCollection(newCollection.items, endpoint.method, endpoint.path);
          const newItem = result?.item;
          if (!newItem) {
            continue;
          }
          const existingFiles = findRequestFilesOnDisk(collectionPath, endpoint.method.toUpperCase(), normalizedPath);

          if (existingFiles.length > 0) {
            for (const existingFile of existingFiles) {
              await syncExistingFile(existingFile, newItem, endpoint);
            }
          } else {
            // The request file was deleted on disk while the endpoint still exists in
            // the spec — rebuild it instead of skipping it silently.
            await createRequestFile(endpoint, newItem, result.folderName);
          }
        }
      }

      // Rebuild request files the user deleted although the endpoint is still in the
      // spec and did not change — nothing else would bring those back.
      if (diff.unchanged?.length > 0 && newCollection) {
        for (const endpoint of diff.unchanged) {
          assertNotCancelled(job);
          const normalizedPath = normalizeUrlPath(endpoint.path);
          const existingFiles = findRequestFilesOnDisk(collectionPath, endpoint.method.toUpperCase(), normalizedPath);
          if (existingFiles.length > 0) {
            continue;
          }
          const result = findItemInCollection(newCollection.items, endpoint.method, endpoint.path);
          if (result?.item) {
            await createRequestFile(endpoint, result.item, result.folderName);
          }
        }
      }

      // Handle drifted endpoints to reset (collection differs from stored spec)
      // These are endpoints where user chose 'accept-incoming' to reset to spec
      if (driftedToReset?.length > 0) {
        // Reuse newCollection if available, otherwise fall back to stored spec
        let driftCollection = newCollection;
        if (!driftCollection) {
          const applySpecEntry = getSpecEntryForUrl(collectionPath);
          const storedSpecPath = applySpecEntry ? path.join(getSpecsDir(), applySpecEntry.filename) : null;
          if (storedSpecPath && fs.existsSync(storedSpecPath)) {
            try {
              driftCollection = openApiToBruno(parseSpec(fs.readFileSync(storedSpecPath, 'utf8')), conversionOptions);
            } catch (err) {
              console.error('[OpenAPI Sync] Error converting stored spec for drift reset:', err);
            }
          }
        }

        if (driftCollection) {
          const specItemsMap = buildSpecItemsMap(driftCollection.items || []);

          for (const endpoint of driftedToReset) {
            assertNotCancelled(job);
            const specItem = specItemsMap.get(endpoint.id);
            if (!specItem) {
              continue;
            }

            if (endpoint.filePath) {
              const fullPath = path.resolve(collectionPath, endpoint.filePath);
              if (!isPathInsideCollection(fullPath, collectionPath)) {
                console.error(`[OpenAPI Sync] Path traversal blocked in driftedToReset: ${endpoint.filePath}`);
                continue;
              }
              if (fs.existsSync(fullPath)) {
                try {
                  const fileFormat = fullPath.endsWith('.yml') || fullPath.endsWith('.yaml') ? 'yml' : 'bru';
                  const existingContent = fs.readFileSync(fullPath, 'utf8');
                  const existingRequest = parseRequest(existingContent, { format: fileFormat });
                  const mergedRequest = mergeSpecIntoRequest(existingRequest, specItem, { fullReset: true });
                  const content = await stringifyRequestViaWorker(mergedRequest, { format: fileFormat });
                  await writeTracked(fullPath, content);
                } catch (err) {
                  console.error(`[OpenAPI Sync] Error resetting drifted endpoint ${endpoint.id}:`, err);
                }
              }
            }
          }
        }
      }

      // A cancelled job stops before writing the spec/config: the requests already
      // written stay, and re-running the sync is idempotent.
      assertNotCancelled(job);

      // Save spec only if we have a valid spec
      if (diff.newSpec && typeof diff.newSpec === 'object') {
        const specContent = diff.newSpecContent || JSON.stringify(diff.newSpec, null, 2);
        await saveOpenApiSpecFile({ collectionPath, content: specContent, sourceUrl });
      }

      if (brunoConfig.openapi?.[0]) {
        const updated = {
          ...brunoConfig.openapi[0],
          lastSyncDate: new Date().toISOString()
        };
        // Only update specHash when we have a valid newSpec, otherwise preserve existing hash
        if (diff.newSpec) {
          updated.specHash = generateSpecHash(diff.newSpec);
        }
        brunoConfig.openapi[0] = updated;
      }

      await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);

      try {
        await writeFieldDocsIntoRequests(collectionPath, diff.newSpec, journal);
      } catch (e) {
        console.warn('[Field docs] sync mode:', e && e.message);
      }

      return { success: true };
    } catch (error) {
      if (error.cancelled) {
        const restored = journal.rollback();
        console.warn(`[OpenAPI Sync] apply stopped (${error.message}), rolled back ${restored} file(s)`);
        return { cancelled: true, timedOut: Boolean(error.timedOut), error: error.message, rolledBack: restored };
      }
      console.error('Error applying OpenAPI sync:', error);
      throw error;
    } finally {
      if (jobId) {
        finishSyncJob(jobId);
      }
    }
  });

  // Update OpenAPI sync configuration (e.g., source URL)
  ipcMain.handle('renderer:update-openapi-sync-config', async (event, { collectionPath, config }) => {
    try {
      const { format, brunoConfig, collectionRoot } = loadBrunoConfig(collectionPath);

      // Merge new config into existing entry (allowlist keys only)
      const allowedKeys = ['sourceUrl', 'groupBy', 'lastSyncDate', 'specHash', 'autoCheck', 'autoCheckInterval'];
      const sanitizedConfig = {};
      for (const key of allowedKeys) {
        if (key in config) {
          sanitizedConfig[key] = config[key];
        }
      }

      // sourceUrl is required — it identifies which entry to create/update
      if (!sanitizedConfig.sourceUrl) {
        throw new Error('sourceUrl is required to update openapi sync config');
      }

      // Validate sourceUrl — reject protocol-based non-http(s) URLs (e.g. ftp://, file://)
      if (sanitizedConfig.sourceUrl.includes('://') && !isValidHttpUrl(sanitizedConfig.sourceUrl)) {
        throw new Error('Invalid URL: only http and https URLs are allowed');
      }

      // Resolve to absolute for consistent internal handling (saveBrunoConfig converts back to relative)
      sanitizedConfig.sourceUrl = resolveSourceUrl(collectionPath, sanitizedConfig.sourceUrl);

      // Update or create the single openapi entry
      const existingEntry = brunoConfig.openapi?.[0];
      if (existingEntry) {
        brunoConfig.openapi = [{ ...existingEntry, ...sanitizedConfig }];
      } else {
        if (!('autoCheck' in sanitizedConfig)) sanitizedConfig.autoCheck = true;
        if (!('autoCheckInterval' in sanitizedConfig)) sanitizedConfig.autoCheckInterval = 5;
        brunoConfig.openapi = [sanitizedConfig];
      }

      // Save updated config
      await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);

      return { success: true };
    } catch (error) {
      console.error('Error updating OpenAPI sync config:', error);
      throw error;
    }
  });

  // Save OpenAPI spec file and update sync metadata (used by both connect and import flows)
  ipcMain.handle('renderer:save-openapi-spec', async (event, { collectionPath, specContent }) => {
    try {
      await saveSpecAndUpdateMetadata({ collectionPath, specContent });
      return { success: true };
    } catch (error) {
      console.error('Error saving OpenAPI spec file:', error);
      throw error;
    }
  });

  // Fetch OpenAPI spec content from a remote URL or local file path
  ipcMain.handle('renderer:fetch-openapi-spec', async (event, {
    collectionUid, collectionPath, sourceUrl, environmentContext
  }) => {
    try {
      const result = await fetchSpecFromSource({ collectionUid, collectionPath, sourceUrl, environmentContext });
      if (result.error) return { error: result.error, errorCode: result.errorCode };
      if (!isValidOpenApiSpec(result.spec)) {
        const error = result.spec?.swagger
          ? 'Swagger 2.0 is not supported. Please convert your spec to OpenAPI 3.x.'
          : 'The source does not contain a valid OpenAPI 3.x specification';
        return { error };
      }
      return { content: result.content };
    } catch (error) {
      return { error: error.message || 'Failed to fetch spec' };
    }
  });

  // Read stored OpenAPI spec file from AppData
  ipcMain.handle('renderer:read-openapi-spec', async (event, { collectionPath }) => {
    try {
      // 集合目录下的 spec 文件比缓存新时优先读文件，避免拿到过期缓存
      const collectionSpec = ['openapi.json', 'openapi.yaml', 'openapi.yml']
        .map((name) => path.join(collectionPath, name))
        .find((candidate) => fs.existsSync(candidate));
      const entry = getSpecEntryForUrl(collectionPath);
      const cachedSpecPath = entry ? path.join(getSpecsDir(), entry.filename) : null;
      const cacheExists = Boolean(cachedSpecPath) && fs.existsSync(cachedSpecPath);
      const cacheFresh = cacheExists
        && (!collectionSpec || fs.statSync(cachedSpecPath).mtimeMs >= fs.statSync(collectionSpec).mtimeMs);
      let specPath = cacheFresh ? cachedSpecPath : (collectionSpec || (cacheExists ? cachedSpecPath : null));
      if (!specPath || !fs.existsSync(specPath)) {
        // 兜底：直接读集合目录下的 spec 文件（例如用「从项目同步」生成的 openapi.json）
        specPath = null;
        for (const name of ['openapi.json', 'openapi.yaml', 'openapi.yml']) {
          const candidate = path.join(collectionPath, name);
          if (fs.existsSync(candidate)) {
            specPath = candidate;
            break;
          }
        }
      }
      if (!specPath || !fs.existsSync(specPath)) return { error: 'Spec file not found' };
      return { content: fs.readFileSync(specPath, 'utf8') };
    } catch (error) {
      return { error: error.message || 'Failed to read spec file' };
    }
  });

  // Remove OpenAPI sync configuration (disconnect sync)
  ipcMain.handle('renderer:remove-openapi-sync-config', async (event, { collectionPath, deleteSpecFile = false }) => {
    try {
      const { format, brunoConfig, collectionRoot } = loadBrunoConfig(collectionPath);

      // Remove openapi config
      delete brunoConfig.openapi;
      await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);

      // Remove spec file and metadata for this collection
      const meta = loadSpecMetadata();
      const entry = (meta[collectionPath] || [])[0];
      if (entry && deleteSpecFile) {
        const specPath = path.join(getSpecsDir(), entry.filename);
        if (fs.existsSync(specPath)) fs.unlinkSync(specPath);
      }
      delete meta[collectionPath];
      saveSpecMetadata(meta);

      return { success: true };
    } catch (error) {
      console.error('Error removing OpenAPI sync config:', error);
      throw error;
    }
  });

  // Add missing endpoints to collection (from stored spec)
  ipcMain.handle('renderer:add-missing-endpoints', async (event, { collectionPath, endpoints }) => {
    try {
      const { format, brunoConfig } = loadBrunoConfig(collectionPath);
      const groupBy = brunoConfig?.openapi?.[0]?.groupBy || 'tags';
      const baseDir = await ensureTargetBase(collectionPath, readProjectBinding(collectionPath)?.target || '', format);
      const specCollection = loadStoredSpecCollection(collectionPath, brunoConfig);

      let addedCount = 0;
      for (const endpoint of endpoints) {
        const result = findItemInCollection(specCollection.items, endpoint.method, endpoint.path);

        if (result) {
          const { item: specItem, folderName } = result;
          let requestDir = baseDir;

          // Use folder name from spec collection structure
          if (folderName && groupBy === 'tags') {
            requestDir = await ensureTagFolder(baseDir, folderName, format);
          }

          const requestContent = await stringifyRequestViaWorker(specItem, { format });
          const sanitizedFilename = `${sanitizeName(specItem.name || path.basename(specItem.filename || '', `.${format}`))}.${format}`;
          await writeFile(path.join(requestDir, sanitizedFilename), requestContent);
          addedCount++;
        }
      }

      return { success: true, addedCount };
    } catch (error) {
      console.error('Error adding missing endpoints:', error);
      throw error;
    }
  });

  // Reset modified endpoints to match the spec
  ipcMain.handle('renderer:reset-endpoints-to-spec', async (event, { collectionPath, endpoints }) => {
    try {
      const { brunoConfig } = loadBrunoConfig(collectionPath);
      const specCollection = loadStoredSpecCollection(collectionPath, brunoConfig);

      let resetCount = 0;
      for (const endpoint of endpoints) {
        // Find the spec version of this endpoint
        const specItem = findItemInCollection(specCollection.items, endpoint.method, endpoint.path)?.item;

        if (specItem && endpoint.pathname) {
          if (!isPathInsideCollection(endpoint.pathname, collectionPath)) {
            console.error(`[OpenAPI Sync] Path traversal blocked in reset-endpoints: ${endpoint.pathname}`);
            continue;
          }

          try {
            const fileFormat = endpoint.pathname.endsWith('.yml') || endpoint.pathname.endsWith('.yaml') ? 'yml' : 'bru';
            const existingContent = fs.readFileSync(endpoint.pathname, 'utf8');
            const existingRequest = parseRequest(existingContent, { format: fileFormat });
            const mergedRequest = mergeSpecIntoRequest(existingRequest, specItem, { fullReset: true });
            const requestContent = await stringifyRequestViaWorker(mergedRequest, { format: fileFormat });
            await writeFile(endpoint.pathname, requestContent);
            resetCount++;
          } catch (err) {
            console.error(`[OpenAPI Sync] Error resetting endpoint ${endpoint.pathname}:`, err);
          }
        }
      }

      return { success: true, resetCount };
    } catch (error) {
      console.error('Error resetting endpoints to spec:', error);
      throw error;
    }
  });

  // Delete endpoints from collection
  ipcMain.handle('renderer:delete-endpoints', async (event, { collectionPath, endpoints }) => {
    try {
      let deletedCount = 0;

      for (const endpoint of endpoints) {
        if (endpoint.pathname && fs.existsSync(endpoint.pathname)) {
          if (!isPathInsideCollection(endpoint.pathname, collectionPath)) {
            console.error(`[OpenAPI Sync] Path traversal blocked in delete-endpoints: ${endpoint.pathname}`);
            continue;
          }
          fs.unlinkSync(endpoint.pathname);
          deletedCount++;
        }
      }

      return { success: true, deletedCount };
    } catch (error) {
      console.error('Error deleting endpoints:', error);
      throw error;
    }
  });

  // -------------------------------------------------------------------------
  // Project binding: a collection may be bound to a source project via
  // `bruno-sync.json`. Running the bundled BrunoSync generator regenerates
  // `<collection>/openapi.json`, then the renderer runs the normal
  // compare + apply flow. Everything here is optional and additive.
  // -------------------------------------------------------------------------
  const resolveGeneratorPath = () => {
    const candidates = [];
    if (process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, 'bruno-sync', 'BrunoSync.java'));
    }
    candidates.push(path.join(app.getPath('userData'), 'bruno-sync', 'BrunoSync.java'));
    candidates.push(path.resolve(__dirname, '../../../../tools/bruno-spring-sync/BrunoSync.java'));
    return candidates.find((p) => p && fs.existsSync(p)) || candidates[0];
  };

  const isCollectionDirectory = (collectionPath) =>
    fs.existsSync(path.join(collectionPath, 'bruno.json'))
    || fs.existsSync(path.join(collectionPath, 'opencollection.yml'));

  // Wire the collection to the freshly generated spec. Works for both the
  // legacy bruno.json format and the opencollection.yml format, and makes sure
  // a `baseUrl` collection variable exists so `{{baseUrl}}` in request URLs
  // resolves.
  const ensureSyncConfig = async (collectionPath, serverUrl) => {
    const loaded = loadBrunoConfig(collectionPath);
    const { format } = loaded;
    let { brunoConfig, collectionRoot } = loaded;
    let changed = false;

    if (!brunoConfig) brunoConfig = {};
    if (!Array.isArray(brunoConfig.openapi)) brunoConfig.openapi = [];
    if (!brunoConfig.openapi[0] || !brunoConfig.openapi[0].sourceUrl) {
      brunoConfig.openapi.unshift({
        sourceUrl: path.join(collectionPath, 'openapi.json'),
        groupBy: 'tags',
        autoCheck: true,
        autoCheckInterval: 5
      });
      changed = true;
    }

    const baseUrl = serverUrl || 'http://localhost:8080';

    if (format === 'yml') {
      if (!collectionRoot) collectionRoot = {};
      collectionRoot.request = collectionRoot.request || {};
      collectionRoot.request.vars = collectionRoot.request.vars || { req: [], res: [] };
      collectionRoot.request.vars.req = collectionRoot.request.vars.req || [];
      if (!collectionRoot.request.vars.req.some((v) => v && v.name === 'baseUrl')) {
        collectionRoot.request.vars.req.push({
          uid: crypto.randomUUID(),
          name: 'baseUrl',
          value: baseUrl,
          enabled: true,
          local: false
        });
        changed = true;
      }
    } else {
      const collectionBruPath = path.join(collectionPath, 'collection.bru');
      const existing = fs.existsSync(collectionBruPath) ? fs.readFileSync(collectionBruPath, 'utf8') : '';
      if (!existing.includes('baseUrl')) {
        const prefix = existing ? (existing.endsWith('\n') ? existing + '\n' : existing + '\n\n') : '';
        fs.writeFileSync(collectionBruPath, `${prefix}vars:pre-request {\n  baseUrl: ${baseUrl}\n}\n`, 'utf8');
      }
    }

    if (changed) {
      await saveBrunoConfig(collectionPath, format, brunoConfig, collectionRoot);
    }
    return loadBrunoConfig(collectionPath).brunoConfig;
  };

  const readProjectBinding = (collectionPath) => {
    const bindingPath = path.join(collectionPath, 'bruno-sync.json');
    if (!fs.existsSync(bindingPath)) {
      return null;
    }
    try {
      return JSON.parse(fs.readFileSync(bindingPath, 'utf8'));
    } catch (error) {
      throw new Error(`Invalid bruno-sync.json: ${error.message}`);
    }
  };

  const runGeneratorSync = (collectionPath, job) =>
    new Promise((resolve) => {
      const binding = readProjectBinding(collectionPath);
      const generator = (binding && binding.generator) || resolveGeneratorPath();
      if (!generator || !fs.existsSync(generator)) {
        return resolve({ error: `Generator not found: ${generator || '(unset)'}` });
      }
      if (isCancelled(job)) {
        return resolve({ cancelled: true, error: 'Sync cancelled' });
      }
      const javaBin = (binding && binding.java) || process.env.BRUNO_JAVA_BIN || 'java';
      const cwd = binding && binding.project && fs.existsSync(binding.project) ? binding.project : collectionPath;
      let child;
      try {
        child = spawn(javaBin, [generator, 'sync', collectionPath], { cwd, env: { ...process.env } });
      } catch (error) {
        return resolve({ error: `Failed to start java: ${error.message}` });
      }
      if (job) {
        job.child = child;
      }
      let stdout = '';
      let stderr = '';
      const budget = job ? Math.max(PROJECT_SYNC_TIMEOUT_MS - (Date.now() - job.startedAt), 1000) : 180000;
      const timer = setTimeout(() => {
        if (job) job.cancelled = true;
        try {
          child.kill('SIGKILL');
        } catch (e) {
          /* ignore */
        }
      }, budget);
      if (job) {
        job.timers.add(timer);
      }
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ error: `Failed to start java (${javaBin}): ${error.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (job) {
          job.child = null;
          job.timers.delete(timer);
        }
        if (isCancelled(job)) {
          return resolve({ cancelled: true, error: (stderr || stdout || 'Sync cancelled').trim(), code, stdout, stderr });
        }
        if (code !== 0) {
          return resolve({ error: (stderr || stdout || 'Generator failed').trim(), code, stdout, stderr });
        }
        resolve({ success: true, stdout, stderr });
      });
    });

  // Scan a Spring project and return the controller/endpoint catalogue (pure JSON on stdout).
  const runGeneratorList = ({ projectPath, src, include, collectionPath }, job) =>
    new Promise((resolve) => {
      let binding = null;
      try {
        if (collectionPath) {
          binding = readProjectBinding(collectionPath);
        }
      } catch (e) {
        binding = null;
      }
      const generator = (binding && binding.generator) || resolveGeneratorPath();
      if (!generator || !fs.existsSync(generator)) {
        return resolve({ error: `Generator not found: ${generator || '(unset)'}` });
      }
      const javaBin = (binding && binding.java) || process.env.BRUNO_JAVA_BIN || 'java';
      const args = [generator, 'list'];
      if (projectPath) {
        args.push('--project', projectPath);
      }
      const srcList = Array.isArray(src) ? src.map((s) => String(s).trim()).filter(Boolean) : [];
      for (const s of srcList) {
        args.push('--src', s);
      }
      const incList = Array.isArray(include) ? include.map((s) => String(s).trim()).filter(Boolean) : [];
      for (const inc of incList) {
        args.push('--include', inc);
      }
      const cwd = projectPath && fs.existsSync(projectPath) ? projectPath : process.cwd();
      if (isCancelled(job)) {
        return resolve({ cancelled: true, error: 'Scan cancelled' });
      }
      let child;
      try {
        child = spawn(javaBin, args, { cwd, env: { ...process.env } });
      } catch (error) {
        return resolve({ error: `Failed to start java: ${error.message}` });
      }
      if (job) {
        job.child = child;
      }
      let stdout = '';
      let stderr = '';
      const budget = job ? Math.max(PROJECT_SYNC_TIMEOUT_MS - (Date.now() - job.startedAt), 1000) : 180000;
      const timer = setTimeout(() => {
        if (job) job.cancelled = true;
        try {
          child.kill('SIGKILL');
        } catch (e) {
          /* ignore */
        }
      }, budget);
      if (job) {
        job.timers.add(timer);
      }
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ error: `Failed to start java (${javaBin}): ${error.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (job) {
          job.child = null;
          job.timers.delete(timer);
        }
        if (isCancelled(job)) {
          return resolve({ cancelled: true, error: (stderr || stdout || 'Scan cancelled').trim(), code, stdout, stderr });
        }
        if (code !== 0) {
          return resolve({ error: (stderr || stdout || 'Generator list failed').trim(), code, stdout, stderr });
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          resolve({ success: true, controllers: parsed.controllers || [], stdout, stderr });
        } catch (e) {
          resolve({ error: `Failed to parse generator output: ${e.message}`, stdout, stderr });
        }
      });
    });

  // Delete request files that exist in the collection but are not present in the
  // freshly generated spec. Independent of the stored-spec state, so it works on
  // a brand new profile too. Returns the list of deleted relative paths.
  const pruneEndpointsNotInSpec = async (collectionPath, spec, journal, job) => {
    const deleted = [];
    if (!spec) return deleted;
    const { brunoConfig } = loadBrunoConfig(collectionPath);
    const conversionOptions = specConversionOptions(brunoConfig, collectionPath);
    const newCollection = openApiToBruno(spec, conversionOptions);
    const specIds = new Set(buildSpecItemsMap(newCollection.items || []).keys());

    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir)) {
        const fullPath = path.join(dir, entry);
        let stats;
        try {
          stats = fs.statSync(fullPath);
        } catch (e) {
          continue;
        }
        if (stats.isDirectory()) {
          if (!RESERVED_FOLDER_NAMES.includes(entry) && entry !== 'node_modules' && entry !== '.git') {
            walk(fullPath);
          }
          continue;
        }
        if (!/\.(bru|ya?ml)$/.test(entry) || /^(folder|collection)\./.test(entry) || entry === 'opencollection.yml') {
          continue;
        }
        try {
          const fileFormat = /\.ya?ml$/.test(entry) ? 'yml' : 'bru';
          const parsed = parseRequest(fs.readFileSync(fullPath, 'utf8'), { format: fileFormat });
          const req = parsed?.request;
          if (!req) continue;
          const method = req.method?.toUpperCase() || 'GET';
          const id = `${method}:${normalizeUrlPath(req.url)}`;
          if (!specIds.has(id) && isPathInsideCollection(fullPath, collectionPath)) {
            assertNotCancelled(job);
            if (journal) {
              journal.beforeDelete(fullPath);
            }
            fs.unlinkSync(fullPath);
            deleted.push(path.relative(collectionPath, fullPath));
          }
        } catch (e) {
          console.warn('[Project Sync] prune skip:', fullPath, e.message);
        }
      }
    };
    walk(collectionPath);
    return deleted;
  };

  // Move existing request files into a target sub-folder (matching the spec's tag folders).
  // Used when a collection was previously synced to the root and is now bound to a folder.
  const relocateEndpointsIntoFolder = async (collectionPath, spec, relTarget, journal, job) => {
    const moved = [];
    if (!spec || !relTarget) return moved;
    const clean = String(relTarget).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) return moved;
    const { format, brunoConfig } = loadBrunoConfig(collectionPath);
    const groupBy = brunoConfig?.openapi?.[0]?.groupBy || 'tags';
    const targetBase = await ensureTargetBase(collectionPath, clean, format);
    const conversionOptions = specConversionOptions(brunoConfig, collectionPath);
    const newCollection = openApiToBruno(spec, conversionOptions);
    const specItemsMap = buildSpecItemsMap(newCollection.items || []);
    const targetBaseAbs = path.resolve(targetBase);
    const touchedDirs = new Set();

    const walk = async (dir) => {
      for (const entry of fs.readdirSync(dir)) {
        const fullPath = path.join(dir, entry);
        let stats;
        try {
          stats = fs.statSync(fullPath);
        } catch (e) {
          continue;
        }
        if (stats.isDirectory()) {
          if (RESERVED_FOLDER_NAMES.includes(entry)) continue;
          await walk(fullPath);
          continue;
        }
        if (!/\.(bru|ya?ml)$/i.test(entry)) continue;
        if (/^(folder|collection)\./.test(entry) || entry === 'opencollection.yml') continue;
        if (entry === 'openapi.json' || entry === 'openapi.yaml' || entry === 'openapi.yml' || entry === 'bruno.json') continue;
        if (path.resolve(dir) === targetBaseAbs) continue;
        try {
          const fileFormat = /\.ya?ml$/i.test(entry) ? 'yml' : 'bru';
          const parsed = parseRequest(fs.readFileSync(fullPath, 'utf8'), { format: fileFormat });
          const req = parsed?.request;
          if (!req) continue;
          const method = req.method?.toUpperCase() || 'GET';
          const id = `${method}:${normalizeUrlPath(req.url)}`;
          const specItem = specItemsMap.get(id);
          if (!specItem) continue;
          let desiredDir = targetBase;
          if (specItem.folderName && groupBy === 'tags') {
            desiredDir = await ensureTagFolder(targetBase, specItem.folderName, fileFormat);
          }
          const desired = path.join(desiredDir, entry);
          if (path.resolve(desired) === path.resolve(fullPath)) continue;
          if (!isPathInsideCollection(desired, collectionPath)) continue;
          assertNotCancelled(job);
          fs.mkdirSync(desiredDir, { recursive: true });
          if (fs.existsSync(desired)) {
            if (journal) {
              journal.beforeDelete(desired);
            }
            fs.unlinkSync(desired);
          }
          if (journal) {
            journal.beforeMove(fullPath, desired);
          }
          fs.renameSync(fullPath, desired);
          touchedDirs.add(dir);
          moved.push(path.relative(collectionPath, desired));
        } catch (e) {
          console.warn('[Project Sync] relocate skip:', fullPath, e.message);
        }
      }
    };
    await walk(collectionPath);

    // Clean up folders that lost all their requests (e.g. an empty tag folder left at the root).
    const hasRequestFile = (dir) => {
      let entries = [];
      try {
        entries = fs.readdirSync(dir);
      } catch (e) {
        return true;
      }
      return entries.some((entry) => /^(?!folder\.|collection\.).*\.(bru|ya?ml)$/i.test(entry) && entry !== 'opencollection.yml');
    };
    const pruneEmptyDirs = (startDir) => {
      let dir = startDir;
      while (path.resolve(dir) !== path.resolve(collectionPath) && isPathInsideCollection(dir, collectionPath)) {
        if (path.resolve(dir) === targetBaseAbs || targetBaseAbs.startsWith(path.resolve(dir) + path.sep)) break;
        if (hasRequestFile(dir)) break;
        for (const entry of fs.readdirSync(dir)) {
          if (/^folder\.(bru|ya?ml)$/i.test(entry)) {
            try {
              fs.unlinkSync(path.join(dir, entry));
            } catch (e) {}
          }
        }
        try {
          fs.rmdirSync(dir);
        } catch (e) {
          break;
        }
        dir = path.dirname(dir);
      }
    };
    for (const dir of Array.from(touchedDirs)) {
      pruneEmptyDirs(dir);
    }
    return moved;
  };


/* ---------------- 请求 Docs：把参数/字段/响应描述写进 docs（标记块，幂等） ---------------- */

const FIELD_DOCS_START = '<!-- bruno-sync:docs:start -->';
const FIELD_DOCS_END = '<!-- bruno-sync:docs:end -->';

const escapeMdCell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();

const resolveSchemaRef = (spec, schema) => {
  if (!schema) return null;
  if (!schema.$ref) return schema;
  const name = schema.$ref.split('/').pop();
  return (spec.components && spec.components.schemas && spec.components.schemas[name]) || null;
};

const schemaTypeLabel = (spec, schema) => {
  if (!schema) return '';
  if (schema.$ref) return schema.$ref.split('/').pop();
  if (schema.type === 'array') return `${schemaTypeLabel(spec, schema.items) || 'object'}[]`;
  if (!schema.type) return schema.properties ? 'object' : '';
  return schema.format ? `${schema.type}(${schema.format})` : schema.type;
};

const flattenSchemaRows = (spec, schema, prefix, depth, inheritedRequired, out) => {
  const resolved = resolveSchemaRef(spec, schema);
  if (!resolved || depth > 4) return out;
  const required = resolved.required || inheritedRequired || [];
  const props = resolved.properties || {};
  Object.keys(props).forEach((key) => {
    const raw = props[key];
    const child = resolveSchemaRef(spec, raw) || {};
    const name = prefix ? `${prefix}.${key}` : key;
    out.push({
      name,
      type: schemaTypeLabel(spec, raw),
      required: required.includes(key),
      description: child.description || (raw && raw.description) || '',
      depth
    });
    if (child.properties) {
      flattenSchemaRows(spec, child, name, depth + 1, child.required, out);
    } else if (child.type === 'array') {
      const item = resolveSchemaRef(spec, child.items);
      if (item && item.properties) flattenSchemaRows(spec, item, `${name}[]`, depth + 1, item.required, out);
    }
  });
  return out;
};

const mdTable = (header, rows) => {
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  rows.forEach((r) => lines.push(`| ${r.map(escapeMdCell).join(' | ')} |`));
  return lines.join('\n');
};

const findSpecOperation = (spec, pathKey, method) => {
  const m = String(method).toLowerCase();
  const direct = spec.paths && spec.paths[pathKey] && spec.paths[pathKey][m];
  if (direct) return direct;
  // spec 的 path 用 {id}，Bruno 请求用的是 :id —— 统一归一化后再比
  for (const key of Object.keys(spec.paths || {})) {
    if (normalizeUrlPath(key) === pathKey) {
      const op = spec.paths[key][m];
      if (op) return op;
    }
  }
  return null;
};

const buildFieldDocsMarkdown = (spec, pathKey, method) => {
  const op = findSpecOperation(spec, pathKey, method);
  if (!op) return '';
  const sections = [];

  const params = (op.parameters || []).map((p) => [p.name, schemaTypeLabel(spec, p.schema), p.required ? '是' : '', p.description || '']);
  if (params.length) {
    sections.push(`#### 参数\n\n${mdTable(['名称', '类型', '必填', '描述'], params)}`);
  }

  const content0 = op.requestBody && op.requestBody.content ? Object.values(op.requestBody.content)[0] : null;
  const bodyRows = content0 && content0.schema ? flattenSchemaRows(spec, content0.schema, '', 0, null, []) : [];
  if (bodyRows.length) {
    const title = `#### 请求体${op.requestBody && op.requestBody.description ? ` — ${op.requestBody.description}` : ''}`;
    const rows = bodyRows.map((r) => [`${'　'.repeat(r.depth)}${r.name}`, r.type, r.required ? '是' : '', r.description]);
    sections.push(`${title}\n\n${mdTable(['字段', '类型', '必填', '描述'], rows)}`);
  }

  const resKey = Object.keys(op.responses || {}).find((k) => k.startsWith('2')) || Object.keys(op.responses || {})[0];
  const resObj = resKey ? op.responses[resKey] : null;
  const resContent = resObj && resObj.content ? Object.values(resObj.content)[0] : null;
  const resRows = resContent && resContent.schema ? flattenSchemaRows(spec, resContent.schema, '', 0, null, []) : [];
  if (resRows.length) {
    const title = `#### 响应 ${resKey}${resObj && resObj.description ? ` — ${resObj.description}` : ''}`;
    const rows = resRows.map((r) => [`${'　'.repeat(r.depth)}${r.name}`, r.type, r.required ? '是' : '', r.description]);
    sections.push(`${title}\n\n${mdTable(['字段', '类型', '必填', '描述'], rows)}`);
  }

  return sections.join('\n\n').trim();
};

const mergeDocsBlock = (existing, block) => {
  const wrapped = `${FIELD_DOCS_START}\n${block}\n${FIELD_DOCS_END}`;
  const esc = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`${esc(FIELD_DOCS_START)}[\\s\\S]*?${esc(FIELD_DOCS_END)}`);
  const text = typeof existing === 'string' ? existing : '';
  if (re.test(text)) return text.replace(re, wrapped);
  const base = text.replace(/\s+$/, '');
  return base ? `${base}\n\n${wrapped}` : wrapped;
};

const writeFieldDocsIntoRequests = async (collectionPath, specArg, journal) => {
  const result = { updated: [], skipped: 0, total: 0 };
  let spec = specArg && specArg.paths ? specArg : null;
  if (!spec) {
    const entry = getSpecEntryForUrl(collectionPath);
    let specPath = entry ? path.join(getSpecsDir(), entry.filename) : null;
    if (!specPath || !fs.existsSync(specPath)) {
      for (const name of ['openapi.json', 'openapi.yaml', 'openapi.yml']) {
        const candidate = path.join(collectionPath, name);
        if (fs.existsSync(candidate)) {
          specPath = candidate;
          break;
        }
      }
    }
    if (!specPath || !fs.existsSync(specPath)) return result;
    try {
      spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
    } catch (e) {
      return result;
    }
  }
  if (!spec || !spec.paths) return result;

  const files = [];
  const collect = (dir) => {
    for (const entryName of fs.readdirSync(dir)) {
      const full = path.join(dir, entryName);
      let st;
      try {
        st = fs.statSync(full);
      } catch (e) {
        continue;
      }
      if (st.isDirectory()) {
        if (!RESERVED_FOLDER_NAMES.includes(entryName) && entryName !== 'node_modules' && entryName !== '.git') collect(full);
        continue;
      }
      if (!/\.(bru|ya?ml)$/.test(entryName)) continue;
      if (/^(folder|collection)\./.test(entryName) || entryName === 'opencollection.yml') continue;
      if (/^openapi\.(json|ya?ml)$/.test(entryName) || entryName === 'bruno.json') continue;
      files.push(full);
    }
  };
  collect(collectionPath);
  result.total = files.length;

  for (const fullPath of files) {
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const fileFormat = /\.ya?ml$/.test(fullPath) ? 'yml' : 'bru';
      const parsed = parseRequest(content, { format: fileFormat });
      const req = parsed && parsed.request;
      if (!req) continue;
      const method = (req.method || 'GET').toUpperCase();
      const pathKey = normalizeUrlPath(req.url);
      const block = buildFieldDocsMarkdown(spec, pathKey, method);
      if (!block) {
        result.skipped++;
        continue;
      }
      const existing = typeof req.docs === 'string' ? req.docs : '';
      const nextDocs = mergeDocsBlock(existing, block);
      if (nextDocs === existing) {
        result.skipped++;
        continue;
      }
      const next = { ...parsed, request: { ...req, docs: nextDocs } };
      const out = await stringifyRequestViaWorker(next, { format: fileFormat });
      if (journal) {
        journal.beforeWrite(fullPath);
      }
      await writeFile(fullPath, out);
      result.updated.push(path.relative(collectionPath, fullPath));
    } catch (e) {
      console.warn('[Field docs] skip:', fullPath, e && e.message);
    }
  }
  return result;
};

  ipcMain.handle('renderer:write-field-docs', async (event, { collectionPath }) => {
    try {
      if (!collectionPath) return { error: 'collectionPath is required' };
      const result = await writeFieldDocsIntoRequests(collectionPath, null);
      return { success: true, ...result };
    } catch (error) {
      return { error: error.message || String(error) };
    }
  });

  ipcMain.handle('renderer:get-project-binding', async (event, { collectionPath }) => {
    try {
      if (!collectionPath) {
        return { error: 'collectionPath is required' };
      }
      return { binding: readProjectBinding(collectionPath), generator: resolveGeneratorPath() };
    } catch (error) {
      return { error: error.message };
    }
  });

  ipcMain.handle('renderer:list-project-endpoints', async (event, { collectionPath, projectPath, src, include, jobId }) => {
    const job = jobId ? createSyncJob(jobId) : null;
    try {
      if (!projectPath && (!Array.isArray(src) || src.length === 0)) {
        return { error: 'projectPath or src is required' };
      }
      return await runGeneratorList({ projectPath, src, include, collectionPath }, job);
    } catch (error) {
      return { error: error.message };
    } finally {
      if (jobId) {
        finishSyncJob(jobId);
      }
    }
  });

  ipcMain.handle('renderer:bind-and-sync-from-project', async (event, { collectionPath, projectPath, src, include, classes, methods, tags, serverUrl, title, version, pruneRemoved, targetFolder, jobId }) => {
    const job = jobId ? createSyncJob(jobId) : null;
    try {
      if (!collectionPath) {
        return { error: 'collectionPath is required' };
      }
      if (!projectPath || !fs.existsSync(projectPath)) {
        return { error: `Project path not found: ${projectPath}` };
      }
      if (!isCollectionDirectory(collectionPath)) {
        return { error: 'Is not a Bruno collection (bruno.json / opencollection.yml missing)' };
      }
      const binding = { project: path.resolve(projectPath) };
      const srcList = Array.isArray(src) ? src.map((s) => String(s).trim()).filter(Boolean) : [];
      if (srcList.length) {
        binding.src = srcList;
      }
      if (Array.isArray(include) && include.length) {
        binding.include = include;
      }
      if (Array.isArray(classes) && classes.length) {
        binding.classes = classes.map((s) => String(s));
      }
      if (Array.isArray(methods) && methods.length) {
        binding.methods = methods.map((s) => String(s));
      }
      if (Array.isArray(tags) && tags.length) {
        binding.tags = tags.map((s) => String(s));
      }
      if (serverUrl) {
        binding.serverUrl = serverUrl;
      }
      if (title) {
        binding.title = title;
      }
      if (version) {
        binding.version = version;
      }
      const normalizedTarget = typeof targetFolder === 'string' ? targetFolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim() : '';
      if (normalizedTarget) {
        binding.target = normalizedTarget;
      }
      const generator = resolveGeneratorPath();
      if (generator && fs.existsSync(generator)) {
        binding.generator = generator;
      }
      if (process.env.BRUNO_JAVA_BIN) {
        binding.java = process.env.BRUNO_JAVA_BIN;
      }
      fs.writeFileSync(path.join(collectionPath, 'bruno-sync.json'), JSON.stringify(binding, null, 2) + '\n', 'utf8');

      const result = await runGeneratorSync(collectionPath, job);
      if (result.error) {
        return result;
      }
      if (isCancelled(job)) {
        return { cancelled: true, error: 'Sync cancelled' };
      }
      const brunoConfig = await ensureSyncConfig(collectionPath, binding.serverUrl);
      const sourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl || 'openapi.json';

      // Moves and deletions done here are journaled as well, so a cancel / timeout
      // restores the collection instead of leaving half-moved requests.
      const journal = createUndoJournal();
      let moved = [];
      if (binding.target && !isCancelled(job)) {
        try {
          const specPath = path.join(collectionPath, 'openapi.json');
          const spec = fs.existsSync(specPath) ? JSON.parse(fs.readFileSync(specPath, 'utf8')) : null;
          moved = await relocateEndpointsIntoFolder(collectionPath, spec, binding.target, journal, job);
        } catch (e) {
          if (e.cancelled) throw e;
          console.warn('[Project Sync] relocate failed:', e.message);
        }
      }

      let deleted = [];
      if (pruneRemoved && !isCancelled(job)) {
        try {
          const specPath = path.join(collectionPath, 'openapi.json');
          const spec = fs.existsSync(specPath) ? JSON.parse(fs.readFileSync(specPath, 'utf8')) : null;
          deleted = await pruneEndpointsNotInSpec(collectionPath, spec, journal, job);
        } catch (e) {
          if (e.cancelled) throw e;
          console.warn('[Project Sync] prune failed:', e.message);
        }
      }

      assertNotCancelled(job);
      return { success: true, sourceUrl, brunoConfig, deleted, moved, stdout: result.stdout };
    } catch (error) {
      if (error.cancelled) {
        console.warn('[Project Sync] bind cancelled:', error.message);
        return { cancelled: true, timedOut: Boolean(error.timedOut), error: error.message };
      }
      console.error('[Project Sync] bind error:', error);
      return { error: error.message };
    } finally {
      if (jobId) {
        finishSyncJob(jobId);
      }
    }
  });

  ipcMain.handle('renderer:sync-from-project', async (event, { collectionPath }) => {
    try {
      if (!collectionPath) {
        return { error: 'collectionPath is required' };
      }
      const binding = readProjectBinding(collectionPath);
      if (!binding) {
        return { error: 'NOT_BOUND', message: 'Collection is not bound to a project yet (missing bruno-sync.json)' };
      }
      const result = await runGeneratorSync(collectionPath);
      if (result.error) {
        return result;
      }
      const brunoConfig = await ensureSyncConfig(collectionPath, binding.serverUrl);
      const sourceUrl = brunoConfig?.openapi?.[0]?.sourceUrl || 'openapi.json';
      return { success: true, sourceUrl, brunoConfig, stdout: result.stdout };
    } catch (error) {
      console.error('[Project Sync] sync error:', error);
      return { error: error.message };
    }
  });
};

module.exports = registerOpenAPISyncIpc;
module.exports.saveSpecAndUpdateMetadata = saveSpecAndUpdateMetadata;
module.exports.cleanupSpecFilesForCollection = cleanupSpecFilesForCollection;

/* istanbul ignore next */
if (process.env.NODE_ENV === 'test') {
  module.exports._test = {
    maskJsonInterpolations,
    unmaskJsonInterpolations,
    mergeJsonValues,
    mergeJsonBody,
    mergeFieldListPreserving,
    mergeAuth,
    mergeBody,
    mergeSpecIntoRequest,
    declaredBodyOf,
    compareRequestFields,
    jsonLeafTypes,
    jsonValueType,
    specConversionOptions,
    ensureTagFolder,
    findRequestFilesOnDisk,
    findRequestFileOnDisk,
    requestFilePathFor,
    createUndoJournal
  };
}
