package com.example.demo;

import java.util.List;

/** 用户实体 */
public class User extends BaseEntity {
  private String name;
  private String email;
  private Status status;
  private List<String> roles;
  private Address address;
}
