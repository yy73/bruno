package com.example.demo;

import jakarta.validation.constraints.NotBlank;
import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** 创建用户请求体 */
public class CreateUserRequest {
  /** 用户名 */
  @NotBlank(message = "用户名不能为空")
  private String name;

  /** 邮箱 */
  @JsonProperty("email_address")
  private String email;

  /** 标签列表 */
  private List<String> tags;

  @Schema(description = "收货地址")
  private Address address;

  /** 用户 ID（只读） */
  @JsonProperty(access = JsonProperty.Access.READ_ONLY)
  private Long id;
}
