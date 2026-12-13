package com.example.demo;

import org.springframework.web.bind.annotation.*;
import jakarta.validation.Valid;
import java.util.List;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityScheme;
import io.swagger.v3.oas.annotations.enums.SecuritySchemeType;

/**
 * 用户管理接口
 * 提供用户的增删改查能力。
 */
@RestController
@RequestMapping("/api/users")
@SecurityScheme(name = "bearerAuth", type = SecuritySchemeType.HTTP, scheme = "bearer", bearerFormat = "JWT")
@SecurityRequirement(name = "bearerAuth")
public class UserController {

  /**
   * 获取单个用户
   * 按 id 查询用户详情。
   *
   * @param id      用户 ID
   * @param verbose 是否返回详细信息
   * @return 用户详情
   */
  @GetMapping("/{id}")
  @Operation(summary = "获取单个用户")
  @ApiResponses({
      @ApiResponse(code = 400, message = "参数错误"),
      @ApiResponse(code = 404, message = "用户不存在")
  })
  public User getUser(@PathVariable("id") Long id,
                      @RequestParam(name = "verbose", required = false, defaultValue = "false") Boolean verbose) {
    return null;
  }

  /**
   * 查询用户列表
   *
   * @param keyword 按用户名模糊搜索（可空）
   * @param size    每页条数
   * @return 用户列表
   */
  @GetMapping
  public List<User> list(@RequestParam(required = false) String keyword,
                         @RequestParam(defaultValue = "20") int size) {
    return null;
  }

  /**
   * 创建用户
   *
   * @param body 创建用户请求体
   * @return 新建的用户
   */
  @PostMapping
  public User create(@Valid @RequestBody CreateUserRequest body) {
    return null;
  }

  /** 更新用户 */
  @PutMapping("/{id}")
  public User update(@PathVariable Long id, @RequestBody CreateUserRequest body) {
    return null;
  }

  /** 删除用户 */
  @DeleteMapping("/{id}")
  public void delete(@PathVariable Long id) {
  }
}
