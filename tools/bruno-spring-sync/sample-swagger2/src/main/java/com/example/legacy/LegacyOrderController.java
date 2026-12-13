package com.example.legacy;

import io.swagger.annotations.Api;
import io.swagger.annotations.ApiImplicitParam;
import io.swagger.annotations.ApiImplicitParams;
import io.swagger.annotations.ApiOperation;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/** 老项目常见的 Swagger 2（springfox）写法：接口名在 @ApiOperation，参数在 @ApiImplicitParams。 */
@Api(tags = "工单报表v2")
@RestController
@RequestMapping("/flow/report/v2")
public class LegacyOrderController {

    @ApiOperation("综告单列表")
    @ApiImplicitParams({
            @ApiImplicitParam(name = "scope", value = "查询范围：1-当前，2-历史", required = true, dataType = "int"),
            @ApiImplicitParam(name = "type", value = "工单分类：1-故障，2-告警", required = false, dataType = "int"),
            @ApiImplicitParam(name = "pageNum", value = "页码，从1开始", dataType = "int"),
            @ApiImplicitParam(name = "pageSize", value = "每页条数", dataType = "int")
    })
    @GetMapping("/comprehensiveOrderList")
    public Map<String, Object> comprehensiveOrderList(@RequestParam Integer scope,
                                                      @RequestParam(required = false) Integer type,
                                                      @RequestParam(defaultValue = "1") Integer pageNum,
                                                      @RequestParam(defaultValue = "20") Integer pageSize) {
        return null;
    }

    @ApiOperation(value = "综告单详情", notes = "按单号查详情")
    @ApiImplicitParam(name = "orderNo", value = "工单号", required = true, dataType = "string", paramType = "path")
    @GetMapping("/comprehensiveOrder/{orderNo}")
    public Map<String, Object> detail(@PathVariable String orderNo) {
        return null;
    }
}
