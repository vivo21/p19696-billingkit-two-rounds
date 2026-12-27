/** 题包离线运行：关闭遥测；pg 是原生驱动，交给 Node 直接加载，不参与打包。 */
export default {
  telemetry: { enable: false },
  serverExternalPackages: ["pg"],
};
