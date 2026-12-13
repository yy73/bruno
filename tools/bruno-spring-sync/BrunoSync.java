import com.sun.source.doctree.DocCommentTree;
import com.sun.source.doctree.DocTree;
import com.sun.source.tree.*;
import com.sun.source.util.DocTrees;
import com.sun.source.util.JavacTask;
import com.sun.source.util.TreePath;
import com.sun.source.util.TreePathScanner;
import com.sun.source.util.Trees;

import javax.lang.model.element.Modifier;
import javax.tools.*;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * BrunoSync — 把 Spring 项目的接口参数生成 OpenAPI 3.x，并投放到本地 Bruno 集合里，
 * 由 Bruno 内置的 OpenAPI 同步功能（手动「检查更新 → 应用」）落到 .bru 请求。
 *
 * 零依赖：只用 JDK 自带的 javac Tree API 做静态解析，或用 java.net.http 直接抓运行中的 /v3/api-docs。
 *
 * 用法示例：
 *   java BrunoSync.java --src src/main/java --collection /path/to/my-collection
 *   java BrunoSync.java --url http://localhost:8080/v3/api-docs --collection /path/to/my-collection
 *   java BrunoSync.java --src src/main/java --out /tmp/openapi.json --dry-run
 */
public class BrunoSync {

  /* ------------------------------- 入口 ------------------------------- */

  public static void main(String[] args) {
    try {
      if (args.length > 0 && !args[0].startsWith("-")) {
        switch (args[0]) {
          case "bind" -> { cmdBind(args); return; }
          case "sync" -> { cmdSync(args); return; }
          case "list" -> { cmdList(args); return; }
          case "doctor" -> { cmdDoctor(args); return; }
          case "help" -> { Options.printHelp(); return; }
          default -> {
            fail("未知子命令: " + args[0] + "（可用 bind / sync / list / doctor，或不带子命令直接用 --src / --url）");
            return;
          }
        }
      }
      Options opt = Options.parse(args);
      if (opt.help) {
        Options.printHelp();
        return;
      }
      runGeneration(opt);
    } catch (Exception e) {
      System.err.println("失败: " + e.getMessage());
      if (System.getenv("BRUNO_SYNC_DEBUG") != null) {
        e.printStackTrace();
      }
      System.exit(1);
    }
  }

  /* ------------------------- 子命令：bind / sync ------------------------- */

  static void cmdBind(String[] args) throws Exception {
    if (args.length < 2) {
      fail("用法: bind <集合目录> --project <项目目录> [--src src/main/java ...] [--include 包 ...] [--class 控制器 ...] [--method \"GET /path\" ...] [--tag 标签 ...] [--server-url URL] [--title T] [--java /path/java] [--generator /path/BrunoSync.java]");
      return;
    }
    Path collection = Paths.get(args[1]).toAbsolutePath().normalize();
    if (!Files.isDirectory(collection)) { fail("集合目录不存在: " + collection); return; }
    if (!Files.exists(collection.resolve("bruno.json")) && !Files.exists(collection.resolve("opencollection.yml"))) {
      fail("不是 Bruno 集合（缺少 bruno.json）: " + collection);
      return;
    }

    String project = null, serverUrl = null, title = null, version = null, javaBin = null, generator = null;
    List<String> srcs = new ArrayList<>();
    List<String> includes = new ArrayList<>();
    List<String> classes = new ArrayList<>();
    List<String> methods = new ArrayList<>();
    List<String> tags = new ArrayList<>();
    for (int i = 2; i < args.length; i++) {
      String a = args[i];
      switch (a) {
        case "--project" -> project = Options.next(args, ++i, a);
        case "--src" -> srcs.add(Options.next(args, ++i, a));
        case "--include" -> includes.add(Options.next(args, ++i, a));
        case "--class" -> classes.add(Options.next(args, ++i, a));
        case "--method" -> methods.add(Options.next(args, ++i, a));
        case "--tag" -> tags.add(Options.next(args, ++i, a));
        case "--server-url" -> serverUrl = Options.next(args, ++i, a);
        case "--title" -> title = Options.next(args, ++i, a);
        case "--version" -> version = Options.next(args, ++i, a);
        case "--java" -> javaBin = Options.next(args, ++i, a);
        case "--generator" -> generator = Options.next(args, ++i, a);
        default -> fail("未知参数: " + a);
      }
    }
    if (project == null) { fail("缺少 --project <项目目录>"); return; }
    Path projectPath = Paths.get(project).toAbsolutePath().normalize();
    if (!Files.isDirectory(projectPath)) { fail("项目目录不存在: " + projectPath); return; }
    if (srcs.isEmpty()) srcs.add("src/main/java");

    if (generator == null) {
      String cmd = System.getProperty("sun.java.command");
      if (cmd != null) {
        String first = cmd.trim().split("\\s+")[0];
        if (first.endsWith(".java")) generator = Paths.get(first).toAbsolutePath().normalize().toString();
      }
    }

    Map<String, Object> b = new LinkedHashMap<>();
    b.put("project", projectPath.toString());
    b.put("src", srcs);
    if (!includes.isEmpty()) b.put("include", includes);
    if (!classes.isEmpty()) b.put("classes", classes);
    if (!methods.isEmpty()) b.put("methods", methods);
    if (!tags.isEmpty()) b.put("tags", tags);
    if (serverUrl != null) b.put("serverUrl", serverUrl);
    if (title != null) b.put("title", title);
    if (version != null) b.put("version", version);
    if (javaBin != null) b.put("java", javaBin);
    if (generator != null) b.put("generator", generator);

    Files.writeString(collection.resolve("bruno-sync.json"), Json.write(b) + "\n", StandardCharsets.UTF_8);
    log("已绑定: " + collection.resolve("bruno-sync.json"));
    log("  project = " + projectPath);
    log("  src     = " + srcs);
    if (generator != null) log("  generator = " + generator);
    System.out.println("之后在 Bruno 里点「从项目同步」即可，或运行: sync " + collection);
  }

  static void cmdSync(String[] args) throws Exception {
    if (args.length < 2) { fail("用法: sync <集合目录>"); return; }
    Path collection = Paths.get(args[1]).toAbsolutePath().normalize();
    Path bindingFile = collection.resolve("bruno-sync.json");
    if (!Files.exists(bindingFile)) {
      fail("集合里没有 bruno-sync.json: " + bindingFile + "（先运行 bind " + collection + " --project <项目目录>）");
      return;
    }
    Object parsed = Json.parse(Files.readString(bindingFile, StandardCharsets.UTF_8));
    if (!(parsed instanceof Map<?, ?> b)) { fail("bruno-sync.json 格式错误"); return; }

    String project = asString(b.get("project"));
    if (project == null) { fail("bruno-sync.json 缺少 project"); return; }
    Path projectPath = Paths.get(project).toAbsolutePath().normalize();
    if (!Files.isDirectory(projectPath)) { fail("项目目录不存在: " + projectPath); return; }

    Options opt = new Options();
    opt.collection = collection;
    opt.projectRoot = projectPath;
    Object srcObj = b.get("src");
    if (srcObj instanceof List<?> l && !l.isEmpty()) {
      for (Object s : l) {
        Path p = Paths.get(String.valueOf(s));
        opt.srcRoots.add(p.isAbsolute() ? p : projectPath.resolve(p).normalize());
      }
    }
    // src 为空时留待 runGeneration 自动探测
    Object inc = b.get("include");
    if (inc instanceof List<?> l2) for (Object s : l2) opt.includePkgs.add(String.valueOf(s));
    Object cls = b.get("classes");
    if (cls instanceof List<?> l3) for (Object s : l3) opt.classes.add(String.valueOf(s));
    Object mts = b.get("methods");
    if (mts instanceof List<?> l4) for (Object s : l4) opt.methods.add(String.valueOf(s));
    Object tgs = b.get("tags");
    if (tgs instanceof List<?> l5) for (Object s : l5) opt.tags.add(String.valueOf(s));
    opt.title = asString(b.get("title"));
    opt.version = asString(b.get("version"));
    opt.serverUrl = asString(b.get("serverUrl"));
    opt.url = asString(b.get("url"));
    if (opt.title == null) opt.title = collection.getFileName() == null ? null : collection.getFileName().toString();

    log("按 bruno-sync.json 同步: project=" + projectPath + " src=" + opt.srcRoots);
    runGeneration(opt);
  }

  static String asString(Object o) { return o == null ? null : String.valueOf(o); }

  /**
   * 子命令 list：扫描源码，把控制器与接口清单以纯 JSON 打到 stdout，供 Bruno 弹窗做勾选。
   * 只按 --include 包前缀过滤（包范围是硬边界）；不使用 class/method/tag 选择，
   * 因为弹窗要先展示全量再让用户勾选。
   */
  static void cmdList(String[] args) throws Exception {
    LOG_TO_STDERR = true;
    Options opt = new Options();
    for (int i = 1; i < args.length; i++) {
      String a = args[i];
      switch (a) {
        case "--project" -> opt.projectRoot = Paths.get(Options.next(args, ++i, a)).toAbsolutePath().normalize();
        case "--src" -> opt.srcRoots.add(Paths.get(Options.next(args, ++i, a)));
        case "--include" -> opt.includePkgs.add(Options.next(args, ++i, a));
        default -> fail("未知参数: " + a);
      }
    }
    if (opt.projectRoot == null && opt.srcRoots.isEmpty()) {
      fail("list 需要 --project <项目目录> 或 --src <源码目录>");
      return;
    }
    List<Path> resolved = new ArrayList<>();
    for (Path p : opt.srcRoots) {
      resolved.add(p.isAbsolute() || opt.projectRoot == null ? p : opt.projectRoot.resolve(p).normalize());
    }
    opt.srcRoots = resolved;
    resolveSourceRoots(opt);
    if (opt.srcRoots.isEmpty()) { fail("未找到 Java 源码目录"); return; }

    SpringScanner scanner = new SpringScanner(opt);
    List<ClassModel> cs = scanner.discoverControllers();
    List<Object> controllersOut = new ArrayList<>();
    for (ClassModel c : cs) {
      String tagName = c.tagName != null ? c.tagName : scanner.tagNameFor(c.simpleName);
      Map<String, Object> co = new LinkedHashMap<>();
      co.put("qualifiedName", c.qualifiedName);
      co.put("simpleName", c.simpleName);
      co.put("tag", tagName);
      co.put("description", c.description);
      List<Object> eps = new ArrayList<>();
      for (MethodModel m : c.methods) {
        if (m.httpMethods.isEmpty()) continue;
        List<String> fullPaths = joinPaths(c.basePaths, m.paths);
        for (String httpMethod : m.httpMethods) {
          for (String fullPath : fullPaths) {
            Map<String, Object> eo = new LinkedHashMap<>();
            eo.put("key", httpMethod + " " + fullPath);
            eo.put("method", httpMethod);
            eo.put("path", fullPath);
            eo.put("operationId", m.name);
            eo.put("summary", m.summary);
            eps.add(eo);
          }
        }
      }
      co.put("endpoints", eps);
      controllersOut.add(co);
    }
    Map<String, Object> root = new LinkedHashMap<>();
    root.put("controllers", controllersOut);
    System.out.println(Json.write(root));
  }

  /**
   * 子命令 doctor：只读自检。打印 JDK、源码目录、文件数、语法错误、控制器与接口数，
   * 用于排查「为什么同步出来是空的」。
   */
  static void cmdDoctor(String[] args) throws Exception {
    LOG_TO_STDERR = true;
    Options opt = new Options();
    for (int i = 1; i < args.length; i++) {
      String a = args[i];
      switch (a) {
        case "--project" -> opt.projectRoot = Paths.get(Options.next(args, ++i, a)).toAbsolutePath().normalize();
        case "--src" -> opt.srcRoots.add(Paths.get(Options.next(args, ++i, a)));
        case "--include" -> opt.includePkgs.add(Options.next(args, ++i, a));
        default -> fail("未知参数: " + a);
      }
    }
    if (opt.projectRoot == null && opt.srcRoots.isEmpty()) {
      fail("doctor 需要 --project <项目目录> 或 --src <源码目录>");
      return;
    }
    List<Path> resolved = new ArrayList<>();
    for (Path p : opt.srcRoots) {
      resolved.add(p.isAbsolute() || opt.projectRoot == null ? p : opt.projectRoot.resolve(p).normalize());
    }
    opt.srcRoots = resolved;
    resolveSourceRoots(opt);

    System.out.println("Java: " + System.getProperty("java.version") + " (" + System.getProperty("java.vendor") + ")");
    if (opt.srcRoots.isEmpty()) {
      System.out.println("源码目录: (未找到)");
      System.out.println("结果: 没有可扫描的 Java 源码目录。用 --project 指向项目根，或用 --src 指定 src/main/java。");
      return;
    }
    System.out.println("源码目录: " + opt.srcRoots.stream().map(Path::toString).collect(Collectors.joining(", ")));

    SpringScanner scanner = new SpringScanner(opt);
    int fileCount = scanner.javaFiles().size();
    List<ClassModel> controllers = scanner.discoverControllers();
    List<String> errors = scanner.syntaxErrors();
    System.out.println("Java 文件: " + fileCount);
    System.out.println("解析错误: " + errors.size());
    for (String e : errors) System.out.println("  - " + e);
    System.out.println("控制器: " + controllers.size());
    for (ClassModel c : controllers) {
      int n = 0;
      for (MethodModel m : c.methods) {
        if (m.httpMethods.isEmpty()) continue;
        n += m.httpMethods.size() * joinPaths(c.basePaths, m.paths).size();
      }
      String tag = c.tagName != null ? c.tagName : scanner.tagNameFor(c.simpleName);
      System.out.println("  - " + c.qualifiedName + " (" + tag + "): " + n + " 接口");
    }
    if (controllers.isEmpty()) {
      System.out.println("提示: 未发现控制器。请确认类上有 @RestController/@Controller，方法上有 @GetMapping/@PostMapping 等映射注解。");
    }
  }

  /** 真正的生成逻辑（被 main 的参数模式与 sync 子命令共用）。 */
  /**
   * 修正源码目录：剔除不存在的项；若结果为空，则从项目根（必要时向上最多 3 级）
   * 自动探测「单模块 src/main/java」或「多模块 <module>/src/main/java」。
   */
  static void resolveSourceRoots(Options opt) {
    List<Path> existing = new ArrayList<>();
    for (Path p : opt.srcRoots) {
      if (Files.isDirectory(p)) {
        existing.add(p);
      } else {
        log("忽略不存在的源码目录: " + p);
      }
    }
    if (!existing.isEmpty()) {
      // 兕底：自动补扫同级同名前缀兄弟模块（如 workflow-service-core），
      // 使包装类/实体（源码在兄弟模块）可被解析；include 过滤保证不因此多出接口。
      Path anchor = opt.projectRoot;
      if (anchor == null) {
        Path first = existing.get(0).toAbsolutePath().normalize();
        // 约定布局 src/main/java：上溯 3 层（java→main→src）得模块根
        if (first.endsWith("src/main/java")) {
          anchor = first.getParent().getParent().getParent();
        }
      }
      if (anchor != null && anchor.getFileName() != null && anchor.getParent() != null) {
        String prefix = anchor.getFileName().toString();
        Path normAnchor = anchor.toAbsolutePath().normalize();
        try (Stream<Path> kids = Files.list(anchor.getParent())) {
          kids.filter(Files::isDirectory)
              .filter(d -> !d.toAbsolutePath().normalize().equals(normAnchor))
              .filter(d -> d.getFileName().toString().startsWith(prefix))
              .map(d -> d.resolve("src/main/java"))
              .filter(Files::isDirectory)
              .map(Path::toAbsolutePath)
              .map(Path::normalize)
              .filter(d -> existing.stream().noneMatch(e -> e.toAbsolutePath().normalize().equals(d)))
              .sorted()
              .forEach(d -> { log("自动补扫兄弟模块源码: " + d); existing.add(d); });
        } catch (IOException ignored) {
          // 无权限等，跳过兑底
        }
      }
      opt.srcRoots = existing;
      return;
    }
    Path start = opt.projectRoot != null ? opt.projectRoot : opt.srcRoots.isEmpty() ? null : opt.srcRoots.get(0);
    List<Path> detected = autoDetectSourceRoots(start);
    if (!detected.isEmpty()) {
      log("自动探测到源码目录: " + detected);
      opt.srcRoots = detected;
    }
  }

  static List<Path> autoDetectSourceRoots(Path start) {
    List<Path> out = new ArrayList<>();
    if (start == null) return out;
    Path cur = start.toAbsolutePath().normalize();
    for (int depth = 0; depth < 4 && cur != null; depth++) {
      List<Path> found = new ArrayList<>();
      Path direct = cur.resolve("src/main/java");
      if (Files.isDirectory(direct)) {
        found.add(direct);
      } else {
        try (java.util.stream.Stream<Path> kids = Files.list(cur)) {
          kids.filter(Files::isDirectory)
              .map(k -> k.resolve("src/main/java"))
              .filter(Files::isDirectory)
              .sorted()
              .forEach(found::add);
        } catch (IOException ignored) {
          // 无权限等，继续向上找
        }
      }
      if (!found.isEmpty()) return found;
      cur = cur.getParent();
    }
    return out;
  }

  static void runGeneration(Options opt) throws Exception {
      Map<String, Object> spec;
      if (opt.url != null) {
        log("抓取运行中的接口文档: " + opt.url);
        spec = fetchSpec(opt.url);
      } else {
        if (opt.srcRoots.isEmpty() && opt.projectRoot == null) {
          fail("缺少参数：--src <源码目录> 或 --url <api-docs 地址>");
          return;
        }
        resolveSourceRoots(opt);
        log("静态解析源码: " + opt.srcRoots);
        spec = new SpringScanner(opt).scan();
      }

      applyMeta(spec, opt);

      String json = Json.write(spec) + "\n";

      if (opt.dryRun) {
        System.out.println(json);
        log("dry-run：未写文件。paths=" + pathCount(spec));
        return;
      }

      Path outFile = opt.outFile();
      Files.createDirectories(outFile.toAbsolutePath().getParent());
      Files.writeString(outFile, json, StandardCharsets.UTF_8);
      log("已写入 spec: " + outFile + "  (paths=" + pathCount(spec) + ", 条目=" + operationCount(spec) + ")");

      if (opt.collection != null) {
        boolean patched = registerInCollection(opt.collection, outFile);
        ensureBaseUrlVar(opt.collection, baseUrlOf(spec, opt));
        if (patched) {
          log("已登记到集合配置: " + opt.collection.resolve("bruno.json") + " (brunoConfig.openapi[0].sourceUrl=" +
              relPosix(opt.collection, outFile) + ")");
        }
      }

      System.out.println();
      System.out.println("下一步（在 Bruno 里，一次性配置后每次只需两步）：");
      System.out.println("  1) 打开该集合并选中它 → 右上角 OpenAPI 图标（或集合 ⋯ 菜单 → OpenAPI）");
      System.out.println("  2) 点「Check for updates / 检查更新」→「Sync Now / 应用」→ 请求即出现在侧栏");
      System.out.println("  之后再跑本工具覆盖 spec，再点一次「检查更新 → 应用」即可。");
  }

  /* ------------------------------ 选项 ------------------------------ */

  static final class Options {
    Path projectRoot;
    List<Path> srcRoots = new ArrayList<>();
    String url;
    Path collection;
    Path out;
    String title;
    String version;
    String serverUrl;
    List<String> includePkgs = new ArrayList<>();
    List<String> classes = new ArrayList<>();
    List<String> methods = new ArrayList<>();
    List<String> tags = new ArrayList<>();
    boolean dryRun;
    boolean help;

    static Options parse(String[] args) {
      Options o = new Options();
      for (int i = 0; i < args.length; i++) {
        String a = args[i];
        switch (a) {
          case "-h", "--help" -> o.help = true;
          case "--src" -> o.srcRoots.add(Paths.get(next(args, ++i, a)));
          case "--url" -> o.url = next(args, ++i, a);
          case "--collection" -> o.collection = Paths.get(next(args, ++i, a)).toAbsolutePath().normalize();
          case "--out" -> o.out = Paths.get(next(args, ++i, a)).toAbsolutePath().normalize();
          case "--title" -> o.title = next(args, ++i, a);
          case "--version" -> o.version = next(args, ++i, a);
          case "--server-url" -> o.serverUrl = next(args, ++i, a);
          case "--include" -> o.includePkgs.add(next(args, ++i, a));
          case "--class" -> o.classes.add(next(args, ++i, a));
          case "--method" -> o.methods.add(next(args, ++i, a));
          case "--tag" -> o.tags.add(next(args, ++i, a));
          case "--dry-run" -> o.dryRun = true;
          default -> {
            if (a.startsWith("--src=")) o.srcRoots.add(Paths.get(a.substring(6)));
            else if (a.startsWith("--url=")) o.url = a.substring(6);
            else if (a.startsWith("--collection=")) o.collection = Paths.get(a.substring(13)).toAbsolutePath().normalize();
            else if (a.startsWith("--out=")) o.out = Paths.get(a.substring(6)).toAbsolutePath().normalize();
            else if (a.startsWith("--title=")) o.title = a.substring(8);
            else if (a.startsWith("--version=")) o.version = a.substring(10);
            else if (a.startsWith("--server-url=")) o.serverUrl = a.substring(13);
            else if (a.startsWith("--include=")) o.includePkgs.add(a.substring(10));
            else if (a.startsWith("--class=")) o.classes.add(a.substring(8));
            else if (a.startsWith("--method=")) o.methods.add(a.substring(9));
            else if (a.startsWith("--tag=")) o.tags.add(a.substring(6));
            else fail("未知参数: " + a);
          }
        }
      }
      return o;
    }

    private static String next(String[] args, int i, String flag) {
      if (i >= args.length) {
        fail(flag + " 缺少取值");
      }
      return args[i];
    }

    Path outFile() {
      if (out != null) return out;
      if (collection != null) return collection.resolve("openapi.json");
      return Paths.get("openapi.json").toAbsolutePath().normalize();
    }

    static void printHelp() {
      System.out.println("""
          BrunoSync — Spring 接口 → OpenAPI 3 → 本地 Bruno 集合

          参数：
            --src <dir>            Java 源码根目录（可重复），如 src/main/java
            --url <api-docs>       直接抓运行中的 OpenAPI 文档（如 http://localhost:8080/v3/api-docs）
            --collection <dir>     Bruno 集合目录；spec 默认写到 <collection>/openapi.json，
                                   并自动登记到 bruno.json 的 brunoConfig.openapi
            --out <file>           指定 spec 输出路径（默认：collection/openapi.json 或 ./openapi.json）
            --title <t>            覆盖 info.title
            --version <v>          覆盖 info.version（默认 1.0.0）
            --server-url <u>       覆盖 servers[0].url（默认 http://localhost:8080）
            --include <pkg>        只扫描指定包前缀（可重复）
            --class <类名>         只导入指定控制器（qualifiedName 或 simpleName，可重复；= 整类全导入）
            --method <"GET /p">    只导入指定接口，key 形如 "GET /api/users/{id}"（可重复）
            --tag <标签>           只导入指定 tag 下的接口（可重复）
            --dry-run              只打印 JSON，不写文件
            -h, --help             帮助

          子命令：
            bind <集合目录> --project <项目目录> [...]   写 bruno-sync.json 绑定
            sync <集合目录>                              按 bruno-sync.json 重新生成
            list --project <项目目录> [--src ...] [--include ...]   输出控制器/接口清单 JSON（供弹窗勾选）
            doctor --project <项目目录> [--src ...] [--include ...] 只读自检：JDK/源码目录/文件数/语法错误/控制器接口数
          """);
    }
  }

  /* ------------------------ 抓取运行中的 spec ------------------------ */

  @SuppressWarnings("unchecked")
  static Map<String, Object> fetchSpec(String url) throws Exception {
    HttpClient client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(10))
        .followRedirects(HttpClient.Redirect.NORMAL)
        .build();
    HttpRequest req = HttpRequest.newBuilder(URI.create(url))
        .timeout(Duration.ofSeconds(30))
        .header("Accept", "application/json")
        .GET()
        .build();
    HttpResponse<String> res = client.send(req, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
    if (res.statusCode() / 100 != 2) {
      fail("GET " + url + " 返回 HTTP " + res.statusCode() + "；若是 springdoc，可尝试 " + url.replaceAll("/+$", "") + "/v3/api-docs");
    }
    String body = res.body();
    if (body == null || body.isBlank()) fail("响应为空: " + url);
    Object parsed;
    try {
      parsed = Json.parse(body);
    } catch (RuntimeException e) {
      fail("响应不是 JSON（若服务返回 YAML，请改用 springdoc 的 /v3/api-docs 或加 .json 后缀）: " + e.getMessage());
      return null;
    }
    if (!(parsed instanceof Map)) fail("响应不是 JSON 对象");
    Map<String, Object> spec = (Map<String, Object>) parsed;
    Object openapi = spec.get("openapi");
    if (!(openapi instanceof String s) || !s.startsWith("3.")) {
      Object swagger = spec.get("swagger");
      fail("不是 OpenAPI 3.x 文档（" + (swagger != null ? "检测到 Swagger " + swagger + "，Bruno 不支持" : "缺少 openapi 字段") + "）");
    }
    return spec;
  }

  static void applyMeta(Map<String, Object> spec, Options opt) {
    Object infoObj = spec.get("info");
    Map<String, Object> info = infoObj instanceof Map ? castMap(infoObj) : new LinkedHashMap<>();
    info.putIfAbsent("title", opt.title != null ? opt.title : "Imported API");
    if (opt.title != null) info.put("title", opt.title);
    if (opt.version != null) info.put("version", opt.version);
    info.putIfAbsent("version", "1.0.0");
    spec.put("info", info);

    if (opt.serverUrl != null) {
      spec.put("servers", List.of(Map.of("url", opt.serverUrl)));
    } else {
      Object servers = spec.get("servers");
      if (!(servers instanceof List) || ((List<?>) servers).isEmpty()) {
        spec.put("servers", List.of(Map.of("url", "http://localhost:8080")));
      }
    }
    spec.putIfAbsent("paths", new LinkedHashMap<>());
  }

  /* ----------------------- 登记到 Bruno 集合配置 ----------------------- */

  @SuppressWarnings("unchecked")
  static boolean registerInCollection(Path collection, Path specFile) throws IOException {
    if (!Files.isDirectory(collection)) {
      fail("集合目录不存在: " + collection);
      return false;
    }
    Path brunoJson = collection.resolve("bruno.json");
    if (!Files.exists(brunoJson)) {
      if (Files.exists(collection.resolve("opencollection.yml"))) {
        log("该集合是 opencollection.yml 格式，请用 Bruno 界面「OpenAPI → 选文件」连接一次（本工具不自动改 yml）。");
        return false;
      }
      fail("不是 Bruno 集合（缺少 bruno.json）: " + collection);
      return false;
    }

    String raw = Files.readString(brunoJson, StandardCharsets.UTF_8);
    Object parsed = Json.parse(raw);
    if (!(parsed instanceof Map)) {
      fail("bruno.json 不是 JSON 对象");
      return false;
    }
    Map<String, Object> config = castMap(parsed);

    // brunoConfig 在 bru 格式里就是 bruno.json 顶层本身
    Object openapiObj = config.get("openapi");
    List<Object> openapi = openapiObj instanceof List ? castList(openapiObj) : new ArrayList<>();
    Map<String, Object> entry;
    if (!openapi.isEmpty() && openapi.get(0) instanceof Map) {
      entry = castMap(openapi.get(0));
    } else {
      entry = new LinkedHashMap<>();
    }

    String rel = relPosix(collection, specFile);
    boolean changed = !rel.equals(entry.get("sourceUrl"));
    entry.put("sourceUrl", rel);
    if (!(entry.get("autoCheck") instanceof Boolean)) entry.put("autoCheck", true);
    if (!(entry.get("autoCheckInterval") instanceof Number)) entry.put("autoCheckInterval", 5);
    if (!(entry.get("groupBy") instanceof String)) entry.put("groupBy", "tags");

    if (openapi.isEmpty()) openapi.add(entry);
    else openapi.set(0, entry);
    config.put("openapi", openapi);

    Files.writeString(brunoJson, Json.write(config) + "\n", StandardCharsets.UTF_8);
    return changed || true;
  }


  /** 生成器默认让请求走 {{baseUrl}}；这里把 baseUrl 写进 collection.bru 的 vars:pre-request，免去手动建环境。 */
  static void ensureBaseUrlVar(Path collection, String baseUrl) throws IOException {
    if (baseUrl == null || baseUrl.isBlank()) return;
    // yml 格式集合由 Bruno 前端写 opencollection.yml，这里不碰 collection.bru
    if (!Files.exists(collection.resolve("bruno.json"))) return;
    Path collBru = collection.resolve("collection.bru");
    String existing = Files.exists(collBru) ? Files.readString(collBru, StandardCharsets.UTF_8) : "";
    if (existing.contains("baseUrl")) return;
    StringBuilder sb = new StringBuilder(existing);
    if (!existing.isEmpty() && !existing.endsWith("\n")) sb.append('\n');
    if (!existing.isEmpty()) sb.append('\n');
    sb.append("vars:pre-request {\n  baseUrl: ").append(baseUrl).append("\n}\n");
    Files.writeString(collBru, sb.toString(), StandardCharsets.UTF_8);
    log("已在 collection.bru 注入 baseUrl 变量: " + baseUrl);
  }

  @SuppressWarnings("unchecked")
  static String baseUrlOf(Map<String, Object> spec, Options opt) {
    if (opt.serverUrl != null) return opt.serverUrl;
    Object servers = spec.get("servers");
    if (servers instanceof List<?> l && !l.isEmpty() && l.get(0) instanceof Map<?, ?> m) {
      Object u = m.get("url");
      if (u instanceof String s && !s.isBlank()) return s;
    }
    return "http://localhost:8080";
  }

  static String relPosix(Path base, Path file) {
    try {
      String rel = base.toAbsolutePath().normalize()
          .relativize(file.toAbsolutePath().normalize()).toString();
      return rel.replace('\\', '/');
    } catch (IllegalArgumentException e) {
      return file.toAbsolutePath().toString().replace('\\', '/');
    }
  }

  /* =========================== 静态源码解析 =========================== */

  static final class SpringScanner {
    private final Options opt;
    private final Map<String, ClassModel> classesBySimple = new LinkedHashMap<>();
    private final Map<String, ClassModel> classesByQualified = new LinkedHashMap<>();
    private final List<ClassModel> controllers = new ArrayList<>();
    private final Map<String, Object> securitySchemes = new LinkedHashMap<>();
    private final List<String> syntaxErrors = new ArrayList<>();
    private final Set<String> warnedSecurity = new HashSet<>();
    private Trees trees;
    private DocTrees docs;
    private final String defaultTag;

    SpringScanner(Options opt) {
      this.opt = opt;
      this.defaultTag = "default";
    }

    @SuppressWarnings("unchecked")
    Map<String, Object> scan() throws IOException {
      List<Path> files = collectJavaFiles();
      if (files.isEmpty()) {
        fail("在 " + opt.srcRoots + " 下没有找到 .java 文件。"
            + "多模块 Maven 项目请把源码目录写成一行一个的 <模块>/src/main/java（例如 ai-api/src/main/java），"
            + "或把「源码目录」留空，让工具自动探测各模块。");
      }
      List<ClassModel> sortedControllers = parseAndIndex(files);

      Map<String, Object> paths = new LinkedHashMap<>();
      Map<String, Object> schemas = new LinkedHashMap<>();
      Map<String, Object> tags = new LinkedHashMap<>();

      for (ClassModel c : sortedControllers) {
        String tagName = c.tagName != null ? c.tagName : tagNameFor(c.simpleName);
        tags.putIfAbsent(tagName, tagObj(tagName, c.description));

        for (MethodModel m : c.methods) {
          if (m.httpMethods.isEmpty()) continue;
          List<String> fullPaths = joinPaths(c.basePaths, m.paths);
          for (String httpMethod : m.httpMethods) {
            for (String fullPath : fullPaths) {
              if (!endpointIncluded(c, tagName, httpMethod, fullPath)) continue;
              Map<String, Object> pathItem = (Map<String, Object>) paths
                  .computeIfAbsent(fullPath, k -> new LinkedHashMap<String, Object>());
              Map<String, Object> op = buildOperation(c, m, tagName, schemas);
              String key = httpMethod.toLowerCase(Locale.ROOT);
              if (!pathItem.containsKey(key)) pathItem.put(key, op);
            }
          }
        }
      }

      Map<String, Object> spec = new LinkedHashMap<>();
      spec.put("openapi", "3.0.3");
      spec.put("info", infoObj());
      spec.put("servers", List.of(Map.of("url", opt.serverUrl != null ? opt.serverUrl : "http://localhost:8080")));
      if (!tags.isEmpty()) spec.put("tags", new ArrayList<>(tags.values()));

      // 按路径排序，稳定输出
      Map<String, Object> sortedPaths = new LinkedHashMap<>();
      paths.keySet().stream().sorted().forEach(k -> sortedPaths.put(k, paths.get(k)));
      spec.put("paths", sortedPaths);

      if (!schemas.isEmpty() || !securitySchemes.isEmpty()) {
        Map<String, Object> components = new LinkedHashMap<>();
        if (!schemas.isEmpty()) {
          Map<String, Object> sortedSchemas = new LinkedHashMap<>();
          schemas.keySet().stream().sorted().forEach(k -> sortedSchemas.put(k, schemas.get(k)));
          components.put("schemas", sortedSchemas);
        }
        if (!securitySchemes.isEmpty()) {
          Map<String, Object> sortedSecurity = new LinkedHashMap<>();
          securitySchemes.keySet().stream().sorted().forEach(k -> sortedSecurity.put(k, securitySchemes.get(k)));
          components.put("securitySchemes", sortedSecurity);
        }
        spec.put("components", components);
      }
      return spec;
    }

    /** 扫描并索引控制器（已按 qualifiedName 排序，并按 include 包前缀过滤），供 scan 与 list 子命令共用。 */
    List<ClassModel> discoverControllers() throws IOException {
      List<Path> files = collectJavaFiles();
      if (files.isEmpty()) {
        fail("在 " + opt.srcRoots + " 下没有找到 .java 文件。"
            + "多模块 Maven 项目请把源码目录写成一行一个的 <模块>/src/main/java（例如 ai-api/src/main/java），"
            + "或把「源码目录」留空，让工具自动探测各模块。");
      }
      return parseAndIndex(files);
    }

    /** 解析源码并建立类/接口模型。trees/docs 仅在本方法内有效（构建模型时已取尽所需信息）。 */
    private List<ClassModel> parseAndIndex(List<Path> files) throws IOException {
      JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
      if (compiler == null) fail("需要 JDK（未找到 javac 编译器；请用 JDK 运行，而非 JRE）");

      DiagnosticCollector<JavaFileObject> diags = new DiagnosticCollector<>();
      int afterParse = 0;
      try (StandardJavaFileManager fm = compiler.getStandardFileManager(diags, null, StandardCharsets.UTF_8)) {
        Iterable<? extends JavaFileObject> units = fm.getJavaFileObjectsFromFiles(
            files.stream().map(Path::toFile).collect(Collectors.toList()));
        JavacTask task = (JavacTask) compiler.getTask(null, fm, diags,
            List.of("-proc:none", "-nowarn"), null, units);
        Iterable<? extends CompilationUnitTree> parsed = task.parse();
        afterParse = diags.getDiagnostics().size();
        try {
          task.analyze();
        } catch (Throwable ignored) {
          // 缺依赖时 analyze 会报错，但 parse 树已足够我们做语法级提取
        }
        trees = Trees.instance(task);
        docs = DocTrees.instance(task);

        List<CompilationUnitTree> unitsList = new ArrayList<>();
        for (CompilationUnitTree cu : parsed) unitsList.add(cu);

        // 第一遍：索引所有类/记录/枚举（parseMethod/firstSentence 在此阶段用完 trees/docs）
        for (CompilationUnitTree cu : unitsList) {
          new Indexer(cu).scan(cu, null);
        }
      }

      // 只统计 parse 阶段的语法错误；analyze 阶段的「缺依赖」语义错误不计入
      syntaxErrors.clear();
      int seen = 0;
      for (Diagnostic<? extends JavaFileObject> d : diags.getDiagnostics()) {
        if (seen++ >= afterParse) break;
        if (d.getKind() != Diagnostic.Kind.ERROR) continue;
        String src = d.getSource() == null ? "?" : Paths.get(String.valueOf(d.getSource().getName())).getFileName().toString();
        syntaxErrors.add(src + ":" + d.getLineNumber() + ": " + d.getMessage(null));
      }
      if (!syntaxErrors.isEmpty()) {
        log(syntaxErrors.size() + " 个文件有语法错误，已按语法级解析继续（可用 doctor 子命令查看明细）");
      }
      buildSecuritySchemes();

      List<ClassModel> out = new ArrayList<>();
      for (ClassModel c : controllers) {
        if (!opt.includePkgs.isEmpty()
            && opt.includePkgs.stream().noneMatch(p -> c.qualifiedName.startsWith(p))) {
          continue;
        }
        out.add(c);
      }
      out.sort(Comparator.comparing(c -> c.qualifiedName));
      return out;
    }

    /** 收集所有类上的 @SecurityScheme，生成 components.securitySchemes（语法级读取，不依赖 classpath）。 */
    private void buildSecuritySchemes() {
      securitySchemes.clear();
      for (ClassModel c : classesBySimple.values()) {
        String name = unquote(c.classAnn.get("SecurityScheme.name"));
        if (name == null || name.isBlank()) continue;
        String type = schemeTypeToken(c.classAnn.get("SecurityScheme.type"));
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", type == null ? "http" : type);
        putIfPresent(s, "scheme", unquote(c.classAnn.get("SecurityScheme.scheme")));
        putIfPresent(s, "bearerFormat", unquote(c.classAnn.get("SecurityScheme.bearerFormat")));
        putIfPresent(s, "in", schemeTypeToken(c.classAnn.get("SecurityScheme.in")));
        putIfPresent(s, "description", cleanAnn(c.classAnn.get("SecurityScheme.description")));
        if ("apiKey".equals(s.get("type"))) putIfPresent(s, "name", unquote(c.classAnn.get("SecurityScheme.paramName")));
        securitySchemes.put(name.trim(), s);
      }
    }

    /** 操作级 security：方法级 @SecurityRequirement 优先，其次类级；只保留已声明的安全方案。 */
    private List<Object> securityObjects(MethodModel m, ClassModel owner) {
      List<String> names = m.securityRequirements.isEmpty() ? owner.securityRequirements : m.securityRequirements;
      List<Object> out = new ArrayList<>();
      for (String n : names) {
        if (n == null || n.isBlank()) continue;
        if (!securitySchemes.containsKey(n)) {
          if (warnedSecurity.add(n)) log("安全要求 " + n + " 没有对应的 @SecurityScheme，已忽略");
          continue;
        }
        out.add(Map.of(n, List.of()));
      }
      return out;
    }

    /** 本类 + 父类（沿 extends 递归）的字段：子类优先、按字段名去重、防环形继承。 */
    private List<FieldModel> allFields(ClassModel cm) {
      List<FieldModel> out = new ArrayList<>();
      Set<String> seenFields = new HashSet<>();
      Set<String> seenClasses = new HashSet<>();
      ClassModel cur = cm;
      int depth = 0;
      while (cur != null && depth++ < 10) {
        if (cur.qualifiedName != null && !seenClasses.add(cur.qualifiedName)) break;
        for (FieldModel f : cur.fields) {
          if (seenFields.add(f.name)) out.add(f);
        }
        cur = (cur.superclassName == null || cur.superclassName.isBlank()) ? null : resolveClass(cur.superclassName);
      }
      return out;
    }

    /** doctor 用：源码目录下的 .java 文件清单。 */
    List<Path> javaFiles() throws IOException {
      return collectJavaFiles();
    }

    /** doctor 用：最近一次解析收集到的语法错误（file:line: message）。 */
    List<String> syntaxErrors() {
      return syntaxErrors;
    }

    /** 接口级过滤：class/tag/method 三者全空=全量；否则命中任一即导入。key 形如 "GET /api/users/{id}"。 */
    private boolean endpointIncluded(ClassModel c, String tagName, String httpMethod, String fullPath) {
      if (opt.classes.isEmpty() && opt.methods.isEmpty() && opt.tags.isEmpty()) return true;
      if (opt.classes.contains(c.qualifiedName) || opt.classes.contains(c.simpleName)) return true;
      if (!opt.tags.isEmpty() && opt.tags.contains(tagName)) return true;
      return opt.methods.contains(httpMethod + " " + fullPath);
    }

    private Map<String, Object> infoObj() {
      Map<String, Object> info = new LinkedHashMap<>();
      info.put("title", opt.title != null ? opt.title : "Imported API");
      info.put("version", opt.version != null ? opt.version : "1.0.0");
      return info;
    }

    private List<Path> collectJavaFiles() throws IOException {
      List<Path> files = new ArrayList<>();
      for (Path root : opt.srcRoots) {
        Path abs = root.toAbsolutePath().normalize();
        if (!Files.isDirectory(abs)) {
          log("跳过不存在的目录: " + abs);
          continue;
        }
        try (Stream<Path> s = Files.walk(abs)) {
          s.filter(p -> p.toString().endsWith(".java"))
              .filter(p -> !p.toString().contains("/target/"))
              .filter(p -> !p.toString().contains("/build/"))
              .forEach(files::add);
        }
      }
      return files;
    }

    /* --------------------------- 索引 --------------------------- */

    private final class Indexer extends TreePathScanner<Void, Void> {
      private final CompilationUnitTree cu;
      private final String pkg;

      Indexer(CompilationUnitTree cu) {
        this.cu = cu;
        this.pkg = cu.getPackageName() == null ? "" : cu.getPackageName().toString();
      }

      @Override
      public Void visitClass(ClassTree node, Void v) {
        String simple = node.getSimpleName().toString();
        if (simple.isEmpty()) return super.visitClass(node, v);

        TreePath path = getCurrentPath();
        ClassModel cm = new ClassModel();
        cm.simpleName = simple;
        cm.qualifiedName = pkg.isEmpty() ? simple : pkg + "." + simple;
        cm.kind = node.getKind();
        cm.cu = cu;
        cm.path = path;
        cm.description = firstSentence(path);
        Map<String, String> clsAnn = annotations(node.getModifiers());
        cm.classAnn = clsAnn;
        cm.basePaths = pathsFrom(clsAnn, "RequestMapping");
        cm.tagName = tagFrom(clsAnn);
        cm.superclassName = node.getExtendsClause() == null ? null : node.getExtendsClause().toString();
        cm.typeParams = new ArrayList<>();
        for (Tree tp : node.getTypeParameters()) {
          cm.typeParams.add(((TypeParameterTree) tp).getName().toString());
        }
        cm.securityRequirements = securityRequirements(node.getModifiers());

        boolean isController = clsAnn.containsKey("RestController") || clsAnn.containsKey("Controller");
        boolean isRestController = clsAnn.containsKey("RestController");

        // 字段/枚举常量
        for (Tree member : node.getMembers()) {
          if (!(member instanceof VariableTree vt)) continue;
          if (vt.getType() == null) continue;
          Set<String> flags = flagsOf(vt.getModifiers());
          if (flags.contains("STATIC")) continue;
          if (flags.contains("TRANSIENT")) continue;
          FieldModel f = new FieldModel();
          Map<String, String> fa = annotations(vt.getModifiers());
          if (fa.containsKey("JsonIgnore")) continue;
          f.name = jsonName(fa, vt.getName().toString());
          f.typeText = vt.getType().toString();
          f.description = firstNonBlank(
              firstSentence(new TreePath(path, vt)),
              cleanAnn(fa.get("Schema.description")),
              cleanAnn(fa.get("ApiModelProperty.value")),
              cleanAnn(fa.get("NotBlank.message")),
              cleanAnn(fa.get("NotNull.message")),
              cleanAnn(fa.get("NotEmpty.message")),
              cleanAnn(fa.get("Size.message")));
          f.required = fa.containsKey("NotNull") || fa.containsKey("NotBlank")
              || fa.containsKey("NotEmpty") || fa.containsKey("NonNull");
          cm.fields.add(f);
        }

        // 枚举常量名
        if (node.getKind() == Tree.Kind.ENUM) {
          for (Tree member : node.getMembers()) {
            if (member instanceof VariableTree vt && vt.getInitializer() instanceof NewClassTree
                && vt.getType() != null && vt.getType().toString().equals(simple)) {
              cm.enumValues.add(vt.getName().toString());
            }
          }
        }

        // 方法
        for (Tree member : node.getMembers()) {
          if (!(member instanceof MethodTree mt)) continue;
          MethodModel mm = parseMethod(cm, mt, path);
          if (mm != null) cm.methods.add(mm);
        }

        if (isController || isRestController) {
          if (!cm.methods.isEmpty()) controllers.add(cm);
        }

        classesBySimple.putIfAbsent(simple, cm);
        classesByQualified.putIfAbsent(cm.qualifiedName, cm);
        return super.visitClass(node, v);
      }

      private MethodModel parseMethod(ClassModel owner, MethodTree mt, TreePath ownerPath) {
        Map<String, String> ann = annotations(mt.getModifiers());
        MethodModel mm = new MethodModel();
        mm.name = mt.getName().toString();
        mm.description = firstSentence(new TreePath(ownerPath, mt));
        mm.securityRequirements = securityRequirements(mt.getModifiers());

        // HTTP 方法与路径
        String mappingAnn = null;
        for (String candidate : List.of("GetMapping", "PostMapping", "PutMapping", "DeleteMapping", "PatchMapping", "RequestMapping")) {
          if (ann.containsKey(candidate)) {
            mappingAnn = candidate;
            break;
          }
        }
        if (mappingAnn == null) return null;

        switch (mappingAnn) {
          case "GetMapping" -> mm.httpMethods.add("GET");
          case "PostMapping" -> mm.httpMethods.add("POST");
          case "PutMapping" -> mm.httpMethods.add("PUT");
          case "DeleteMapping" -> mm.httpMethods.add("DELETE");
          case "PatchMapping" -> mm.httpMethods.add("PATCH");
          default -> {
            List<String> ms = splitTokens(ann.getOrDefault("RequestMapping.method", ""));
            if (ms.isEmpty()) mm.httpMethods.add("GET");
            else for (String s : ms) mm.httpMethods.add(s.substring(s.lastIndexOf('.') + 1).toUpperCase(Locale.ROOT));
          }
        }
        mm.paths = pathsFrom(ann, mappingAnn);
        if (mm.paths.isEmpty()) mm.paths = List.of("");

        // 接口名称：@Operation(summary) → @ApiOperation(value) → Javadoc 首句 → 方法名
        if (ann.containsKey("Operation.summary")) {
          mm.summary = unquote(ann.get("Operation.summary"));
        } else if (ann.containsKey("ApiOperation.value")) {
          mm.summary = cleanAnn(ann.get("ApiOperation.value"));
        } else if (ann.containsKey("ApiOperation")) {
          String v = cleanAnn(ann.get("ApiOperation"));
          if (v != null && !v.isBlank()) mm.summary = v;
        }
        if (mm.summary == null || mm.summary.isBlank()) {
          if (mm.description != null && !mm.description.isBlank()) mm.summary = mm.description;
        }
        // 描述：@Operation(description) 或 Swagger2 @ApiOperation(notes)
        if (ann.containsKey("Operation.description")) {
          mm.description = unquote(ann.get("Operation.description"));
        } else if (ann.containsKey("ApiOperation.notes")) {
          mm.description = cleanAnn(ann.get("ApiOperation.notes"));
        }

        // 返回类型
        mm.returnTypeText = mt.getReturnType() == null ? "void" : mt.getReturnType().toString();

        // 参数
        for (VariableTree p : mt.getParameters()) {
          Map<String, String> pa = annotations(p.getModifiers());
          String typeText = p.getType() == null ? "" : p.getType().toString();
          if (isIgnoredParamType(typeText)) continue;

          ParamModel pm = new ParamModel();
          pm.typeText = typeText;
          pm.name = p.getName().toString();
          pm.javaName = p.getName().toString();

          if (pa.containsKey("RequestBody") || pa.containsKey("RequestPart")) {
            mm.body = pm;
            pm.kind = ParamKind.BODY;
          } else if (pa.containsKey("PathVariable")) {
            pm.kind = ParamKind.PATH;
            pm.name = firstNonEmpty(pa.get("PathVariable.value"), pa.get("PathVariable.name"), pm.name);
            pm.required = true;
          } else if (pa.containsKey("RequestHeader")) {
            pm.kind = ParamKind.HEADER;
            pm.name = firstNonEmpty(pa.get("RequestHeader.value"), pa.get("RequestHeader.name"), pm.name);
            pm.required = !"false".equalsIgnoreCase(pa.get("RequestHeader.required"));
          } else if (pa.containsKey("RequestParam")) {
            pm.kind = ParamKind.QUERY;
            pm.name = firstNonEmpty(pa.get("RequestParam.value"), pa.get("RequestParam.name"), pm.name);
            pm.required = !"false".equalsIgnoreCase(pa.get("RequestParam.required"))
                && !pa.containsKey("RequestParam.defaultValue");
            if (pa.containsKey("RequestParam.defaultValue")) pm.defaultValue = unquote(pa.get("RequestParam.defaultValue"));
          } else if (pa.containsKey("ModelAttribute")) {
            pm.kind = ParamKind.FORM_BEAN;
          } else if (isSimpleType(typeText)) {
            pm.kind = ParamKind.QUERY;
          } else {
            // 未加注解的复杂对象：Spring 当作 model attribute → 拆成查询参数
            pm.kind = ParamKind.FORM_BEAN;
          }
          mm.params.add(pm);
        }

        // Swagger 2：@ApiImplicitParam / @ApiImplicitParams —— 既可能是签名里没有的参数，也可能只是给已有参数补描述
        Map<String, ParamModel> byName = new LinkedHashMap<>();
        for (ParamModel p0 : mm.params) byName.put(p0.name, p0);
        for (Map<String, String> ip : implicitParams(mt)) {
          String pname = ip.get("name");
          if (pname == null || pname.isBlank()) continue;
          ParamModel pm = byName.get(pname);
          boolean isNew = pm == null;
          if (isNew) {
            pm = new ParamModel();
            pm.name = pname;
            pm.javaName = pname;
            String dt = ip.getOrDefault("dataType", "string");
            pm.typeText = (dt == null || dt.isBlank() || "void".equals(dt)) ? "string" : dt;
          }
          String d = cleanAnn(ip.get("value"));
          if (d != null && !d.isBlank() && (pm.description == null || pm.description.isBlank())) pm.description = d;
          if (ip.containsKey("required")) pm.required = "true".equalsIgnoreCase(String.valueOf(ip.get("required")));
          String pt = ip.getOrDefault("paramType", "");
          pt = pt == null ? "" : pt.trim().toLowerCase(Locale.ROOT);
          if (isNew) {
            if ("path".equals(pt)) { pm.kind = ParamKind.PATH; pm.required = true; }
            else if ("header".equals(pt)) pm.kind = ParamKind.HEADER;
            else if ("body".equals(pt)) { pm.kind = ParamKind.BODY; if (mm.body == null) mm.body = pm; else pm.kind = ParamKind.QUERY; }
            else if ("form".equals(pt) || "formdata".equals(pt) || "query".equals(pt)) pm.kind = ParamKind.QUERY;
            else pm.kind = pathContains(mm.paths, pname) ? ParamKind.PATH : ParamKind.QUERY;
            if (pm.kind == ParamKind.PATH) pm.required = true;
            mm.params.add(pm);
            byName.put(pname, pm);
          } else if ("path".equals(pt)) {
            pm.kind = ParamKind.PATH;
            pm.required = true;
          }
        }

        // Javadoc 块标签：@param 名 说明 → 参数描述；@return 说明 → 响应描述
        Map<String, String> tags = blockTags(new TreePath(ownerPath, mt));
        for (ParamModel pm : mm.params) {
          String key = "param." + (pm.javaName != null ? pm.javaName : pm.name);
          String d = tags.get(key);
          if (d != null && !d.isBlank() && (pm.description == null || pm.description.isBlank())) pm.description = d;
        }
        String ret = tags.get("return");
        if (ret != null && !ret.isBlank()) mm.returnDescription = ret;
        mm.responses = apiResponses(mt);
        return mm;
      }
    }

    /* ----------------------- 生成 Operation ----------------------- */

    @SuppressWarnings("unchecked")
    private Map<String, Object> buildOperation(ClassModel owner, MethodModel m, String tag,
                                               Map<String, Object> schemas) {
      Map<String, Object> op = new LinkedHashMap<>();
      op.put("tags", List.of(tag));
      op.put("operationId", m.name);
      if (m.summary != null && !m.summary.isBlank()) op.put("summary", m.summary);
      if (m.description != null && !m.description.isBlank() && !Objects.equals(m.description, m.summary)) {
        op.put("description", m.description);
      }

      List<Object> parameters = new ArrayList<>();
      for (ParamModel p : m.params) {
        if (p.kind == ParamKind.BODY) continue;
        if (p.kind == ParamKind.FORM_BEAN) {
          parameters.addAll(flattenBeanParams(p.typeText, schemas));
          continue;
        }
        Map<String, Object> param = new LinkedHashMap<>();
        param.put("name", p.name);
        param.put("in", switch (p.kind) { case PATH -> "path"; case HEADER -> "header"; default -> "query"; });
        param.put("required", p.kind == ParamKind.PATH || p.required);
        param.put("schema", schemaFor(p.typeText, schemas, 0, Map.of()));
        if (p.defaultValue != null) castMap(param.get("schema")).put("default", p.defaultValue);
        if (p.description != null && !p.description.isBlank()) param.put("description", p.description);
        parameters.add(param);
      }
      if (!parameters.isEmpty()) op.put("parameters", parameters);

      if (m.body != null) {
        Map<String, Object> content = new LinkedHashMap<>();
        String mediaType = isMultipart(m.body.typeText) ? "multipart/form-data" : "application/json";
        Map<String, Object> media = new LinkedHashMap<>();
        media.put("schema", schemaFor(m.body.typeText, schemas, 0, Map.of()));
        content.put(mediaType, media);
        Map<String, Object> requestBody = new LinkedHashMap<>();
        requestBody.put("required", true);
        if (m.body.description != null && !m.body.description.isBlank()) {
          requestBody.put("description", m.body.description);
        }
        requestBody.put("content", content);
        op.put("requestBody", requestBody);
      }

      op.put("responses", responsesFor(m, schemas));
      List<Object> security = securityObjects(m, owner);
      if (!security.isEmpty()) op.put("security", security);
      return op;
    }

    /** 200 由返回类型推断；@ApiResponse(s) 声明的其它状态码并入（同码以注解为准）。 */
    private Map<String, Object> responsesFor(MethodModel m, Map<String, Object> schemas) {
      String t = m.returnTypeText == null ? "void" : m.returnTypeText.trim();
      String unwrapped = unwrapWrapper(t);
      Map<String, Object> response = new LinkedHashMap<>();
      response.put("description",
          (m.returnDescription != null && !m.returnDescription.isBlank()) ? m.returnDescription : "OK");
      if (unwrapped != null && !isVoidLike(unwrapped)) {
        Map<String, Object> media = new LinkedHashMap<>();
        media.put("schema", schemaFor(unwrapped, schemas, 0, Map.of()));
        response.put("content", Map.of("application/json", media));
      }
      Map<String, Object> responses = new LinkedHashMap<>();
      boolean declared200 = false;
      for (ResponseModel r : m.responses) {
        String code = r.code == null ? "" : r.code.trim();
        if (code.isEmpty()) continue;
        if ("200".equals(code)) declared200 = true;
      }
      if (!declared200) responses.put("200", response);
      for (ResponseModel r : m.responses) {
        String code = r.code == null ? "" : r.code.trim();
        if (code.isEmpty()) continue;
        Map<String, Object> resp = new LinkedHashMap<>();
        String desc = r.description == null || r.description.isBlank() ? "OK" : r.description;
        resp.put("description", desc);
        if ("200".equals(code) && !isVoidLike(unwrapped == null ? "void" : unwrapped)) {
          Map<String, Object> media = new LinkedHashMap<>();
          media.put("schema", schemaFor(unwrapped, schemas, 0, Map.of()));
          resp.put("content", Map.of("application/json", media));
        }
        responses.put(code, resp);
      }
      return responses;
    }

    private List<Object> flattenBeanParams(String typeText, Map<String, Object> schemas) {
      List<Object> out = new ArrayList<>();
      ClassModel cm = resolveClass(typeText);
      if (cm == null) return out;
      for (FieldModel f : allFields(cm)) {
        Map<String, Object> param = new LinkedHashMap<>();
        param.put("name", f.name);
        param.put("in", "query");
        param.put("required", f.required);
        param.put("schema", schemaFor(f.typeText, schemas, 1, Map.of()));
        if (f.description != null && !f.description.isBlank()) param.put("description", f.description);
        out.add(param);
      }
      return out;
    }

    /* ----------------------- 类型 → Schema ----------------------- */

    @SuppressWarnings("unchecked")
    private Map<String, Object> schemaFor(String typeText, Map<String, Object> schemas, int depth, Map<String, String> bindings) {
      String t = typeText == null ? "Object" : typeText.trim();
      t = t.replaceAll("@[\\w.]+(\\([^)]*\\))?", "").trim();
      // 类型变量代入：字段类型里的 T/R/E 等按外层泛型实参替换（入口统一做，递归点无需各自处理）
      if (bindings != null && !bindings.isEmpty()) t = substVars(t, bindings);
      if (t.endsWith("[]")) {
        Map<String, Object> arr = new LinkedHashMap<>();
        arr.put("type", "array");
        arr.put("items", schemaFor(t.substring(0, t.length() - 2), schemas, depth + 1, bindings));
        return arr;
      }

      String base = rawType(t);
      List<String> args = typeArgs(t);
      String simpleBase = simpleName(base);
      String lower = simpleBase.toLowerCase(Locale.ROOT);

      switch (lower) {
        case "string", "charsequence", "char", "character" -> { return type("string"); }
        case "int", "integer", "short", "byte" -> { return typed("integer", "int32"); }
        case "long" -> { return typed("integer", "int64"); }
        case "biginteger" -> { return type("integer"); }
        case "float" -> { return typed("number", "float"); }
        case "double", "bigdecimal", "number" -> { return typed("number", "double"); }
        case "boolean" -> { return type("boolean"); }
        case "uuid" -> { return typed("string", "uuid"); }
        case "localdate" -> { return typed("string", "date"); }
        case "localdatetime", "instant", "offsetdatetime", "zoneddatetime", "date", "timestamp" ->
            { return typed("string", "date-time"); }
        case "localtime" -> { return type("string"); }
        case "multipartfile", "part", "resource", "inputstream" -> { return typed("string", "binary"); }
        case "object" -> { return type("object"); }
        case "optional", "responseentity", "httpentity", "mono" -> {
          return args.isEmpty() ? type("object") : schemaFor(args.get(0), schemas, depth + 1, bindings);
        }
        case "flux", "list", "set", "collection", "iterable", "stream", "page", "pageinfo", "slice", "arraylist", "hashset" -> {
          Map<String, Object> arr = new LinkedHashMap<>();
          arr.put("type", "array");
          arr.put("items", args.isEmpty() ? type("object") : schemaFor(args.get(0), schemas, depth + 1, bindings));
          if (lower.equals("page") || lower.equals("slice")) {
            // Spring Data Page 实际返回分页对象，这里退化为数组，避免结构过度复杂
          }
          return arr;
        }
        case "map", "hashmap", "linkedhashmap", "jsonobject" -> {
          Map<String, Object> obj = type("object");
          if (args.size() == 2) obj.put("additionalProperties", schemaFor(args.get(1), schemas, depth + 1, bindings));
          return obj;
        }
        default -> { /* 落入 POJO */ }
      }

      ClassModel cm = resolveClass(t);
      if (cm == null) return type("object");

      if (cm.kind == Tree.Kind.ENUM) {
        Map<String, Object> e = type("string");
        if (!cm.enumValues.isEmpty()) e.put("enum", new ArrayList<>(cm.enumValues));
        return e;
      }

      // 泛型实参代入：形参名 → 实参文本（叠加外层映射；实参先经外层映射替换）
      Map<String, String> my = bindings == null ? new LinkedHashMap<>() : new LinkedHashMap<>(bindings);
      if (!cm.typeParams.isEmpty() && cm.typeParams.size() == args.size()) {
        for (int i = 0; i < args.size(); i++) {
          my.put(cm.typeParams.get(i), substVars(args.get(i), my));
        }
      }

      String schemaName = cm.simpleName;
      // 泛型 POJO 的 schema 名带实参后缀，防 PublicResult<A>/PublicResult<B> 串型
      if (!args.isEmpty() && !cm.typeParams.isEmpty()) {
        StringBuilder sb = new StringBuilder(schemaName);
        for (String a : args) {
          sb.append('_').append(simpleName(a).replaceAll("[^A-Za-z0-9_$]", ""));
        }
        schemaName = sb.toString();
      }
      if (schemas.containsKey(schemaName) || depth > 12) {
        return ref(schemaName);
      }
      // 占位，防止自引用死循环
      schemas.put(schemaName, new LinkedHashMap<String, Object>());
      Map<String, Object> obj = type("object");
      Map<String, Object> props = new LinkedHashMap<>();
      List<Object> required = new ArrayList<>();
      for (FieldModel f : allFields(cm)) {
        props.put(f.name, schemaFor(f.typeText, schemas, depth + 1, my));
        if (f.required) required.add(f.name);
        if (f.description != null && !f.description.isBlank()) {
          castMap(props.get(f.name)).putIfAbsent("description", f.description);
        }
      }
      obj.put("properties", props);
      if (!required.isEmpty()) obj.put("required", required);
      if (cm.description != null && !cm.description.isBlank()) obj.put("description", cm.description);
      schemas.put(schemaName, obj);
      return ref(schemaName);
    }

    private ClassModel resolveClass(String typeText) {
      String base = rawType(typeText);
      String q = base.replace("$", ".");
      ClassModel cm = classesByQualified.get(q);
      if (cm != null) return cm;
      String simple = simpleName(q);
      cm = classesBySimple.get(simple);
      if (cm != null) return cm;
      // 逐级去掉内部类前缀
      while (simple.contains(".")) {
        simple = simple.substring(simple.lastIndexOf('.') + 1);
        cm = classesBySimple.get(simple);
        if (cm != null) return cm;
      }
      return null;
    }

    /* ----------------------- 注释/注解读取 ----------------------- */

    /** 读 Javadoc 块标签：@param 名 说明 / @return 说明。 */
    private Map<String, String> blockTags(TreePath path) {
      Map<String, String> out = new LinkedHashMap<>();
      if (docs == null) return out;
      try {
        DocCommentTree dc = docs.getDocCommentTree(path);
        if (dc == null) return out;
        for (DocTree bt : dc.getBlockTags()) {
          String line = decodeEscapes(bt.toString()).trim();
          if (line.startsWith("@param")) {
            String rest = line.substring("@param".length()).trim();
            int sp = rest.indexOf(' ');
            if (sp < 0) continue;
            String nm = rest.substring(0, sp).trim();
            String desc = rest.substring(sp + 1).replaceAll("\s+", " ").trim();
            if (!nm.isEmpty() && !desc.isEmpty()) out.put("param." + nm, desc);
          } else if (line.startsWith("@return")) {
            String desc = line.substring("@return".length()).replaceAll("\s+", " ").trim();
            if (!desc.isEmpty()) out.put("return", desc);
          }
        }
      } catch (Exception ignored) {
      }
      return out;
    }

    private String firstSentence(TreePath path) {
      if (docs == null) return null;
      try {
        DocCommentTree dc = docs.getDocCommentTree(path);
        if (dc == null) return null;
        String s = render(dc.getFirstSentence());
        if (s == null || s.isBlank()) s = render(dc.getFullBody());
        if (s == null) return null;
        s = decodeEscapes(s);
        // 去掉 javadoc 块标签（@param/@return...）只保留正文首段
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?m)^\\s*@").matcher(s);
        if (m.find()) s = s.substring(0, m.start());
        // 只取首行作为标题/摘要（javadoc 首行惯例即摘要）
        int nl = s.indexOf('\n');
        if (nl > 0) s = s.substring(0, nl);
        return s.replaceAll("\\s+", " ").trim();
      } catch (Exception e) {
        return null;
      }
    }

    private String render(List<? extends DocTree> trees) {
      if (trees == null || trees.isEmpty()) return null;
      StringBuilder sb = new StringBuilder();
      for (DocTree t : trees) sb.append(t.toString());
      return sb.toString().trim();
    }

    private String tagNameFor(String className) {
      if (className.endsWith("Controller")) return className.substring(0, className.length() - "Controller".length());
      return className;
    }

    private Map<String, Object> tagObj(String name, String desc) {
      Map<String, Object> t = new LinkedHashMap<>();
      t.put("name", name);
      if (desc != null && !desc.isBlank()) t.put("description", desc);
      return t;
    }
  }

  /* ---------------------------- 模型 ---------------------------- */

  static final class ClassModel {
    String simpleName;
    String qualifiedName;
    Tree.Kind kind;
    CompilationUnitTree cu;
    TreePath path;
    String description;
    String tagName;
    String superclassName;
    Map<String, String> classAnn = new LinkedHashMap<>();
    List<String> securityRequirements = new ArrayList<>();
    List<String> basePaths = List.of("");
    List<FieldModel> fields = new ArrayList<>();
    List<MethodModel> methods = new ArrayList<>();
    List<String> enumValues = new ArrayList<>();
    List<String> typeParams = new ArrayList<>();
  }

  static final class FieldModel {
    String name;
    String typeText;
    String description;
    boolean required;
  }

  static final class MethodModel {
    String name;
    String summary;
    String description;
    String returnTypeText = "void";
    String returnDescription;
    List<String> httpMethods = new ArrayList<>();
    List<String> paths = new ArrayList<>();
    List<ParamModel> params = new ArrayList<>();
    ParamModel body;
    List<ResponseModel> responses = new ArrayList<>();
    List<String> securityRequirements = new ArrayList<>();
  }

  /** @ApiResponse / @ApiResponses 里声明的状态码与说明。 */
  static final class ResponseModel {
    String code;
    String description;
  }

  enum ParamKind { PATH, QUERY, HEADER, BODY, FORM_BEAN }

  static final class ParamModel {
    ParamKind kind;
    String name;
    String javaName;
    String typeText;
    String description;
    String defaultValue;
    boolean required = true;
  }

  /* ------------------------ 语法工具 ------------------------ */

  static Map<String, String> annotations(ModifiersTree mods) {
    Map<String, String> out = new LinkedHashMap<>();
    if (mods == null) return out;
    for (AnnotationTree a : mods.getAnnotations()) {
      String name = simpleName(a.getAnnotationType().toString());
      List<? extends ExpressionTree> args = a.getArguments();
      boolean singleValue = !args.isEmpty() && !(args.get(0) instanceof AssignmentTree);
      for (ExpressionTree arg : args) {
        if (arg instanceof AssignmentTree as) {
          String key = as.getVariable().toString();
          out.put(name + "." + key, as.getExpression().toString().trim());
          if (key.equals("value")) out.putIfAbsent(name, as.getExpression().toString().trim());
        } else if (singleValue) {
          out.put(name, arg.toString().trim());
        }
      }
      out.putIfAbsent(name, "");
    }
    return out;
  }

  static Set<String> flagsOf(ModifiersTree mods) {
    Set<String> s = new HashSet<>();
    if (mods == null) return s;
    for (Modifier m : mods.getFlags()) s.add(m.name());
    return s;
  }

  /** 从注解里取 value/path 路径列表（支持 {@code {"/a","/b"}} 与 {@code "/a"}）。 */
  static List<String> pathsFrom(Map<String, String> ann, String annName) {
    String raw = ann.get(annName + ".path");
    if (raw == null || raw.isBlank()) raw = ann.get(annName + ".value");
    if ((raw == null || raw.isBlank()) && ann.containsKey(annName)) raw = ann.get(annName);
    List<String> out = new ArrayList<>();
    for (String token : splitTokens(raw)) {
      String v = unquote(token).trim();
      if (!v.isEmpty()) out.add(v);
    }
    return out;
  }

  static String tagFrom(Map<String, String> ann) {
    String name = ann.get("Tag.name");
    if (name != null && !name.isBlank()) return unquote(name).trim();
    // Swagger 2：@Api(tags = {"A","B"}) 或 @Api(value = "A")
    String tags = ann.get("Api.tags");
    if (tags != null) {
      List<String> ts = splitTokens(tags);
      if (!ts.isEmpty()) return unquote(ts.get(0)).trim();
    }
    String value = ann.get("Api.value");
    if (value != null && !value.isBlank()) return unquote(value).trim();
    return null;
  }

  /** 收集方法上的 @ApiImplicitParam / @ApiImplicitParams 参数（从注解语法树直接读，不依赖 classpath）。 */
  static List<Map<String, String>> implicitParams(MethodTree mt) {
    List<Map<String, String>> out = new ArrayList<>();
    for (AnnotationTree at : mt.getModifiers().getAnnotations()) {
      String an = at.getAnnotationType().toString();
      if (an.endsWith("ApiImplicitParams")) {
        for (ExpressionTree arg : at.getArguments()) {
          ExpressionTree v = arg instanceof AssignmentTree ? ((AssignmentTree) arg).getExpression() : arg;
          if (v instanceof NewArrayTree) {
            List<? extends ExpressionTree> inits = ((NewArrayTree) v).getInitializers();
            if (inits != null) {
              for (ExpressionTree e : inits) {
                if (e instanceof AnnotationTree) out.add(annotationArgs((AnnotationTree) e));
              }
            }
          }
        }
      } else if (an.endsWith("ApiImplicitParam")) {
        out.add(annotationArgs(at));
      }
    }
    return out;
  }

  static Map<String, String> annotationArgs(AnnotationTree at) {
    Map<String, String> m = new LinkedHashMap<>();
    for (ExpressionTree arg : at.getArguments()) {
      if (arg instanceof AssignmentTree) {
        AssignmentTree a = (AssignmentTree) arg;
        String key = a.getVariable().toString();
        m.put(key, unquote(a.getExpression().toString()));
      }
    }
    return m;
  }

  static boolean pathContains(List<String> paths, String name) {
    if (paths == null) return false;
    for (String p : paths) {
      if (p != null && p.contains("{" + name + "}")) return true;
    }
    return false;
  }

  static List<String> splitTokens(String raw) {
    List<String> out = new ArrayList<>();
    if (raw == null) return out;
    String s = raw.trim();
    if (s.isEmpty()) return out;
    if (s.startsWith("{") && s.endsWith("}")) s = s.substring(1, s.length() - 1);
    int depth = 0;
    StringBuilder cur = new StringBuilder();
    for (char c : s.toCharArray()) {
      if (c == '<' || c == '(') depth++;
      if (c == '>' || c == ')') depth--;
      if (c == ',' && depth == 0) {
        out.add(cur.toString().trim());
        cur.setLength(0);
      } else {
        cur.append(c);
      }
    }
    if (!cur.toString().isBlank()) out.add(cur.toString().trim());
    out.removeIf(String::isBlank);
    return out;
  }

  static List<String> joinPaths(List<String> bases, List<String> subs) {
    List<String> out = new ArrayList<>();
    List<String> b = bases.isEmpty() ? List.of("") : bases;
    List<String> ss = subs.isEmpty() ? List.of("") : subs;
    for (String base : b) {
      for (String sub : ss) {
        String p = ("/" + (base == null ? "" : base) + "/" + (sub == null ? "" : sub))
            .replaceAll("/{2,}", "/");
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        if (!p.startsWith("/")) p = "/" + p;
        out.add(p);
      }
    }
    return out;
  }

  static String rawType(String t) {
    String s = t.trim();
    int idx = s.indexOf('<');
    if (idx >= 0) s = s.substring(0, idx);
    return s.trim();
  }

  /** 把 typeText 里的类型变量（整词）替换成实参文本，用于泛型实参代入。 */
  static String substVars(String typeText, Map<String, String> bindings) {
    if (typeText == null || bindings == null || bindings.isEmpty()) return typeText;
    String out = typeText;
    for (Map.Entry<String, String> e : bindings.entrySet()) {
      out = out.replaceAll("\\b" + java.util.regex.Pattern.quote(e.getKey()) + "\\b",
          java.util.regex.Matcher.quoteReplacement(e.getValue()));
    }
    return out;
  }

  static List<String> typeArgs(String t) {
    List<String> out = new ArrayList<>();
    int i = t.indexOf('<');
    int j = t.lastIndexOf('>');
    if (i < 0 || j <= i) return out;
    String inner = t.substring(i + 1, j);
    for (String part : splitTokens(inner)) {
      String p = part.trim();
      if (p.startsWith("? extends ")) p = p.substring("? extends ".length()).trim();
      else if (p.startsWith("? super ")) p = p.substring("? super ".length()).trim();
      else if (p.equals("?")) p = "Object";
      out.add(p);
    }
    return out;
  }

  static String simpleName(String fq) {
    String s = fq.trim();
    int idx = s.lastIndexOf('.');
    return idx < 0 ? s : s.substring(idx + 1);
  }

  static String unquote(String s) {
    if (s == null) return null;
    String t = s.trim();
    if (t.length() >= 2 && t.startsWith("\"") && t.endsWith("\"")) {
      t = t.substring(1, t.length() - 1);
      // javac 的 Tree/DocTree.toString() 会把非 ASCII 转成反斜杠+uXXXX 的字面量，这里还原
      t = decodeEscapes(t);
    }
    return t;
  }

  static String jsonName(Map<String, String> ann, String fallback) {
    String v = ann.get("JsonProperty.value");
    if (v == null || v.isBlank()) return fallback;
    String n = unquote(v).trim();
    return n.isEmpty() ? fallback : n;
  }

  /** 注解里的字符串值：去引号 + 还原转义；空串返回 null。 */
  static String cleanAnn(String raw) {
    if (raw == null) return null;
    String v = decodeEscapes(unquote(raw)).trim();
    return v.isEmpty() ? null : v;
  }

  /** 只放非空值，避免生成 "scheme": null 这类脏字段。 */
  static void putIfPresent(Map<String, Object> m, String key, String val) {
    if (val != null && !val.isBlank()) m.put(key, val.trim());
  }

  /** SecuritySchemeType.HTTP → http；无前缀（旧版 Swagger2 写法）原样小写。 */
  static String schemeTypeToken(String raw) {
    if (raw == null || raw.isBlank()) return null;
    String s = raw.trim();
    int dot = s.lastIndexOf('.');
    if (dot >= 0) s = s.substring(dot + 1);
    return s.toLowerCase(Locale.ROOT);
  }

  /** 读 @SecurityRequirement / @SecurityRequirements 里声明的方案名（语法级，不依赖 classpath）。 */
  static List<String> securityRequirements(ModifiersTree mods) {
    List<String> out = new ArrayList<>();
    if (mods == null) return out;
    for (AnnotationTree at : mods.getAnnotations()) {
      String an = at.getAnnotationType().toString();
      if (an.endsWith("SecurityRequirements")) {
        for (ExpressionTree arg : at.getArguments()) {
          ExpressionTree v = arg instanceof AssignmentTree ? ((AssignmentTree) arg).getExpression() : arg;
          if (v instanceof NewArrayTree) {
            List<? extends ExpressionTree> inits = ((NewArrayTree) v).getInitializers();
            if (inits != null) {
              for (ExpressionTree e : inits) {
                if (e instanceof AnnotationTree) addSecurityName(out, (AnnotationTree) e);
              }
            }
          } else if (v instanceof AnnotationTree) {
            addSecurityName(out, (AnnotationTree) v);
          }
        }
      } else if (an.endsWith("SecurityRequirement")) {
        addSecurityName(out, at);
      }
    }
    return out;
  }

  private static void addSecurityName(List<String> out, AnnotationTree at) {
    Map<String, String> args = annotationArgs(at);
    String n = firstNonEmpty(args.get("name"), args.get("value"));
    if (n != null && !n.isBlank() && !out.contains(n)) out.add(n);
  }

  /** 收集方法上的 @ApiResponse / @ApiResponses 状态码（Swagger2 用 code，OpenAPI3 用 responseCode）。 */
  static List<ResponseModel> apiResponses(MethodTree mt) {
    List<ResponseModel> out = new ArrayList<>();
    if (mt.getModifiers() == null) return out;
    for (AnnotationTree at : mt.getModifiers().getAnnotations()) {
      String an = at.getAnnotationType().toString();
      if (an.endsWith("ApiResponses")) {
        for (ExpressionTree arg : at.getArguments()) {
          ExpressionTree v = arg instanceof AssignmentTree ? ((AssignmentTree) arg).getExpression() : arg;
          if (v instanceof NewArrayTree) {
            List<? extends ExpressionTree> inits = ((NewArrayTree) v).getInitializers();
            if (inits != null) {
              for (ExpressionTree e : inits) {
                if (e instanceof AnnotationTree) addResponse(out, (AnnotationTree) e);
              }
            }
          } else if (v instanceof AnnotationTree) {
            addResponse(out, (AnnotationTree) v);
          }
        }
      } else if (an.endsWith("ApiResponse")) {
        addResponse(out, at);
      }
    }
    return out;
  }

  private static void addResponse(List<ResponseModel> out, AnnotationTree at) {
    Map<String, String> args = annotationArgs(at);
    String code = firstNonEmpty(args.get("code"), args.get("responseCode"));
    if (code == null || code.isBlank()) return;
    ResponseModel r = new ResponseModel();
    r.code = code.trim();
    String desc = firstNonEmpty(args.get("message"), args.get("description"));
    r.description = (desc == null || desc.isBlank()) ? null : desc.trim();
    out.add(r);
  }

  static String firstNonBlank(String... vals) {
    for (String v : vals) {
      if (v != null && !v.isBlank()) return v.trim();
    }
    return null;
  }

  static String firstNonEmpty(String... vals) {
    for (String v : vals) {
      if (v != null && !v.isBlank()) {
        String u = unquote(v).trim();
        if (!u.isEmpty()) return u;
      }
    }
    return "";
  }

  static boolean isIgnoredParamType(String t) {
    String s = rawType(t).toLowerCase(Locale.ROOT);
    return s.endsWith("httpservletrequest") || s.endsWith("httpservletresponse")
        || s.endsWith("servletrequest") || s.endsWith("servletresponse")
        || s.endsWith("httpsession") || s.endsWith("principal")
        || s.endsWith("authentication") || s.endsWith("bindingresult")
        || s.endsWith("errors") || s.endsWith("model") || s.endsWith("modelmap")
        || s.endsWith("uriComponentsbuilder".toLowerCase(Locale.ROOT)) || s.endsWith("locale")
        || s.endsWith("redirectattributes") || s.endsWith("webrequest");
  }

  static boolean isSimpleType(String t) {
    String s = rawType(t).toLowerCase(Locale.ROOT);
    return switch (simpleName(s)) {
      case "string", "charsequence", "char", "character", "int", "integer", "long", "short", "byte",
           "double", "float", "boolean", "biginteger", "bigdecimal", "uuid", "localdate", "localdatetime",
           "instant", "offsetdatetime", "zoneddatetime", "date", "localtime" -> true;
      default -> false;
    };
  }

  static boolean isMultipart(String t) {
    String s = rawType(t).toLowerCase(Locale.ROOT);
    return s.endsWith("multipartfile") || s.equals("part") || s.endsWith("multipartfile[]");
  }

  static boolean isVoidLike(String t) {
    String s = rawType(t).toLowerCase(Locale.ROOT);
    return s.equals("void") || s.equals("java.lang.void") || s.equals("unit");
  }

  /** 拆掉 ResponseEntity/HttpEntity/Optional/Mono/Flux 之类的包装，返回内层类型（没有包装返回原类型）。 */
  static String unwrapWrapper(String t) {
    String s = t.trim();
    String base = rawType(s).toLowerCase(Locale.ROOT);
    String simple = simpleName(base);
    if (Set.of("responseentity", "httpentity", "optional", "mono", "flux", "callable", "deferredresult", "completablefuture").contains(simple)) {
      List<String> args = typeArgs(s);
      if (!args.isEmpty()) return unwrapWrapper(args.get(0));
      return "Object";
    }
    return s;
  }

  /* ------------------------ JSON 工具 ------------------------ */


  /** javac 的 DocTree.toString() 会把非 ASCII 渲染成 \\uXXXX，这里还原成真实字符。 */
  static String decodeEscapes(String s) {
    if (s == null || s.indexOf('\\') < 0) return s;
    StringBuilder sb = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '\\' && i + 1 < s.length()) {
        char n = s.charAt(i + 1);
        if (n == 'u' && i + 5 < s.length()) {
          String hex = s.substring(i + 2, i + 6);
          try {
            sb.append((char) Integer.parseInt(hex, 16));
            i += 5;
            continue;
          } catch (NumberFormatException ignored) {
            // 落下去按原样输出
          }
        } else if (n == 'n') { sb.append('\n'); i++; continue; }
        else if (n == 't') { sb.append('\t'); i++; continue; }
        else if (n == 'r') { sb.append('\r'); i++; continue; }
        else if (n == '"' || n == '\\' || n == '\'') { sb.append(n); i++; continue; }
      }
      sb.append(c);
    }
    return sb.toString();
  }

  static Map<String, Object> type(String t) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("type", t);
    return m;
  }

  static Map<String, Object> typed(String t, String format) {
    Map<String, Object> m = type(t);
    m.put("format", format);
    return m;
  }

  static Map<String, Object> ref(String name) {
    Map<String, Object> r = new LinkedHashMap<>();
    r.put("$ref", "#/components/schemas/" + name);
    return r;
  }

  @SuppressWarnings("unchecked")
  static Map<String, Object> castMap(Object o) {
    return (Map<String, Object>) o;
  }

  @SuppressWarnings("unchecked")
  static List<Object> castList(Object o) {
    return (List<Object>) o;
  }

  static int pathCount(Map<String, Object> spec) {
    Object p = spec.get("paths");
    return p instanceof Map ? ((Map<?, ?>) p).size() : 0;
  }

  static int operationCount(Map<String, Object> spec) {
    int n = 0;
    Object p = spec.get("paths");
    if (p instanceof Map<?, ?> pm) {
      for (Object v : pm.values()) {
        if (v instanceof Map<?, ?> item) {
          for (Object k : item.keySet()) {
            if (Set.of("get", "post", "put", "delete", "patch", "head", "options", "trace").contains(String.valueOf(k).toLowerCase(Locale.ROOT))) n++;
          }
        }
      }
    }
    return n;
  }

  /* ------------------------ 最小 JSON 读写 ------------------------ */

  static final class Json {
    static String write(Object v) {
      StringBuilder sb = new StringBuilder();
      writeValue(sb, v, 0);
      return sb.toString();
    }

    private static void writeValue(StringBuilder sb, Object v, int indent) {
      if (v == null) {
        sb.append("null");
      } else if (v instanceof String s) {
        sb.append(quote(s));
      } else if (v instanceof Number || v instanceof Boolean) {
        sb.append(v);
      } else if (v instanceof Map<?, ?> m) {
        if (m.isEmpty()) {
          sb.append("{}");
          return;
        }
        sb.append("{\n");
        int i = 0;
        for (Map.Entry<?, ?> e : m.entrySet()) {
          pad(sb, indent + 1);
          sb.append(quote(String.valueOf(e.getKey()))).append(": ");
          writeValue(sb, e.getValue(), indent + 1);
          if (++i < m.size()) sb.append(',');
          sb.append('\n');
        }
        pad(sb, indent);
        sb.append('}');
      } else if (v instanceof List<?> l) {
        if (l.isEmpty()) {
          sb.append("[]");
          return;
        }
        sb.append("[\n");
        for (int i = 0; i < l.size(); i++) {
          pad(sb, indent + 1);
          writeValue(sb, l.get(i), indent + 1);
          if (i < l.size() - 1) sb.append(',');
          sb.append('\n');
        }
        pad(sb, indent);
        sb.append(']');
      } else {
        sb.append(quote(String.valueOf(v)));
      }
    }

    private static void pad(StringBuilder sb, int n) {
      sb.append("  ".repeat(n));
    }

    static String quote(String s) {
      StringBuilder sb = new StringBuilder(s.length() + 2);
      sb.append('"');
      for (int i = 0; i < s.length(); i++) {
        char c = s.charAt(i);
        switch (c) {
          case '"' -> sb.append("\\\"");
          case '\\' -> sb.append("\\\\");
          case '\n' -> sb.append("\\n");
          case '\r' -> sb.append("\\r");
          case '\t' -> sb.append("\\t");
          default -> {
            if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
          }
        }
      }
      return sb.append('"').toString();
    }

    static Object parse(String s) {
      Parser p = new Parser(s);
      p.ws();
      Object v = p.value();
      p.ws();
      if (p.i < p.s.length()) throw new RuntimeException("JSON 末尾有多余内容 at " + p.i);
      return v;
    }

    private static final class Parser {
      final String s;
      int i;

      Parser(String s) {
        this.s = s;
      }

      void ws() {
        while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++;
      }

      char peek() {
        if (i >= s.length()) throw new RuntimeException("JSON 意外结束");
        return s.charAt(i);
      }

      Object value() {
        ws();
        char c = peek();
        switch (c) {
          case '{': return object();
          case '[': return array();
          case '"': return string();
          case 't': expect("true"); return Boolean.TRUE;
          case 'f': expect("false"); return Boolean.FALSE;
          case 'n': expect("null"); return null;
          default: return number();
        }
      }

      Map<String, Object> object() {
        Map<String, Object> m = new LinkedHashMap<>();
        i++; // {
        ws();
        if (peek() == '}') { i++; return m; }
        while (true) {
          ws();
          String k = string();
          ws();
          if (peek() != ':') throw new RuntimeException("JSON 缺少冒号 at " + i);
          i++;
          m.put(k, value());
          ws();
          char c = peek();
          if (c == ',') { i++; continue; }
          if (c == '}') { i++; break; }
          throw new RuntimeException("JSON 对象格式错误 at " + i);
        }
        return m;
      }

      List<Object> array() {
        List<Object> l = new ArrayList<>();
        i++; // [
        ws();
        if (peek() == ']') { i++; return l; }
        while (true) {
          l.add(value());
          ws();
          char c = peek();
          if (c == ',') { i++; continue; }
          if (c == ']') { i++; break; }
          throw new RuntimeException("JSON 数组格式错误 at " + i);
        }
        return l;
      }

      String string() {
        if (peek() != '"') throw new RuntimeException("JSON 期望字符串 at " + i);
        i++;
        StringBuilder sb = new StringBuilder();
        while (true) {
          char c = s.charAt(i++);
          if (c == '"') break;
          if (c == '\\') {
            char e = s.charAt(i++);
            switch (e) {
              case 'n' -> sb.append('\n');
              case 'r' -> sb.append('\r');
              case 't' -> sb.append('\t');
              case 'b' -> sb.append('\b');
              case 'f' -> sb.append('\f');
              case '"' -> sb.append('"');
              case '\\' -> sb.append('\\');
              case '/' -> sb.append('/');
              case 'u' -> {
                sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16));
                i += 4;
              }
              default -> sb.append(e);
            }
          } else {
            sb.append(c);
          }
        }
        return sb.toString();
      }

      Object number() {
        int start = i;
        while (i < s.length() && "-+.eE0123456789".indexOf(s.charAt(i)) >= 0) i++;
        String num = s.substring(start, i);
        if (num.isEmpty()) throw new RuntimeException("JSON 无法解析 at " + start);
        if (num.contains(".") || num.contains("e") || num.contains("E")) return Double.parseDouble(num);
        long l = Long.parseLong(num);
        return (l >= Integer.MIN_VALUE && l <= Integer.MAX_VALUE) ? (int) l : l;
      }

      void expect(String word) {
        if (!s.startsWith(word, i)) throw new RuntimeException("JSON 期望 " + word + " at " + i);
        i += word.length();
      }
    }
  }

  /* ---------------------------- 工具 ---------------------------- */

  static void log(String msg) {
    String line = "[bruno-sync] " + msg;
    if (LOG_TO_STDERR) System.err.println(line);
    else System.out.println(line);
  }

  /** list 子命令把日志改道 stderr，保证 stdout 只有一段纯 JSON。 */
  static boolean LOG_TO_STDERR = false;

  static void fail(String msg) {
    throw new RuntimeException(msg);
  }
}
