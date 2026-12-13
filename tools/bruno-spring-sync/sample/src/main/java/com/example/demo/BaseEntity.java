package com.example.demo;

import java.time.LocalDateTime;
import jakarta.validation.constraints.NotNull;

/** 所有实体的公共字段（用于验证父类继承字段展开） */
public class BaseEntity {
  /** 主键 */
  @NotNull
  private Long id;

  /** 创建时间 */
  private LocalDateTime createdAt;
}
