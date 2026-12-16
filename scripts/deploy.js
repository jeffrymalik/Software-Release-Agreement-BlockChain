// Deploy kontrak ReleaseApproval.
// Pemakaian: npx hardhat run scripts/deploy.js --network localhost
//
// Peran (akun bawaan Hardhat, DATA SINTETIS):
//   akun #0 = deployer, akun #1 = vendor, akun #2 = klien
// Aplikasi hanya punya dua peran pengguna: vendor dan klien.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const { ethers, network } = hre;
  const [deployer, vendor, client] = await ethers.getSigners();

  const Factory = await ethers.getContractFactory("ReleaseApproval");
  const contract = await Factory.deploy(vendor.address, client.address);
  const deployTx = contract.deploymentTransaction();
  const receipt = await deployTx.wait();
  const address = await contract.getAddress();

  const info = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    address,
    deployTxHash: deployTx.hash,
    deployBlock: receipt.blockNumber,
    roles: {
      deployer: deployer.address,
      vendor: vendor.address,
      client: client.address,
    },
    abi: JSON.parse(Factory.interface.formatJson()),
  };

  const outDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${network.name}.json`), JSON.stringify(info, null, 2));
  // UI membaca file ini
  fs.writeFileSync(path.join(__dirname, "..", "frontend", "deployment.json"), JSON.stringify(info, null, 2));

  console.log("ReleaseApproval ter-deploy");
  console.log("  network  :", network.name, `(chainId ${info.chainId})`);
  console.log("  alamat   :", address);
  console.log("  tx hash  :", deployTx.hash, "| block", receipt.blockNumber, "| gas", receipt.gasUsed.toString());
  console.log("  vendor   :", vendor.address);
  console.log("  klien    :", client.address);
  console.log(`  disimpan : deployments/${network.name}.json dan frontend/deployment.json`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
