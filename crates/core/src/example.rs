//! The example that comes with openform: a desk arm with real shapes, whose lid is a bit
//! too low. It is inside the program itself, so it is there on every computer, without
//! a download or an account.
//!
//! `example/desk-arm` is an ordinary project folder without the readable copies of its
//! results, which openform makes when it opens a copy. The other folders in `example`
//! hold only the files that are different from the desk arm's: the same board, wires and
//! firmware in another shape.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use openform_contracts::project::Project;

use crate::ProjectError;
use crate::error::At as _;
use crate::folder::{self, Files, PRIVATE};

/// Far more than anyone wants beside each other.
const MOST: u32 = 1000;

type Embedded = &'static [(&'static str, &'static [u8])];

macro_rules! files {
    ($folder:literal, $($name:literal,)*) => {
        &[$(($name, include_bytes!(concat!("example/", $folder, "/", $name)) as &[u8])),*]
    };
}

pub struct Example {
    /// What the command calls it, which is also its folder here.
    pub key: &'static str,
    /// Its folder and its project have this name, and a second copy has a number as well.
    pub name: &'static str,
    /// What is different from the desk arm.
    over: Embedded,
}

/// The first is the one that is made when none is asked for.
pub const ALL: &[Example] = &[
    Example {
        key: "desk-arm",
        name: "Desk arm",
        over: &[],
    },
    Example {
        key: "waving-cat",
        name: "Waving cat",
        over: files![
            "waving-cat",
            "artifacts/arm-code.json",
            "artifacts/arm-shape.json",
            "artifacts/base-code.json",
            "artifacts/base-shape.json",
            "artifacts/files/1365a04273ad40137b8d6bbd7858970e1fead09a78e56733c949f4edff523545",
            "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
            "artifacts/files/470db51c0265cba2f2772012100c742ee86ae9e87c74edf1592b08226f42932a",
            "artifacts/files/4aa46369b4f0078a5c30c5dba3f51f701881ad63b8b839dcfd86a3ec1ae322ee",
            "artifacts/files/79381aa5c82f4eca8bf8dd5d7b180e1d6a296699156a823bd3abeac32c4f4970",
            "artifacts/files/9347346650b04cfe8b2667b35a847cfe5cd2b7d04436275b2c78ddf7539c2a10",
            "artifacts/files/938b3650461e91d130b9ea62363fc4d29a63769cb2b2a2310d1c01cafc6737a0",
            "artifacts/files/98c321f488feef587f8f9f353a805b6307a6818bc582c6bd02f4a8d4942bad07",
            "artifacts/files/9eb019837d909f4963492c0bb98a9bf3f688b5373421c020dd316c27da367b50",
            "artifacts/files/b357e3435e2a90f0ab87050746329c4d2ca9003b7508eff546539a067df6d818",
            "artifacts/files/b9a958d1d466c100a683ae1dd142f24bad636c3854ae35907e32454293613866",
            "artifacts/files/c54ba962ca842bd8612ace5e9722c1a8f9b8818fccd691765906b9eac33af5ce",
            "artifacts/files/f3af315a995cbcb5c0d910784cf82d339725ea454a69844432b3f649d849c389",
            "artifacts/files/f654035d410082b8c79f564da888966beaff1d1e9dd3155808ff0fe04163bcf1",
            "artifacts/files/f860b7f3efe48dcd45e2c8e2e26b98a8af0aadffdad281861d5ddf069e736ec7",
            "artifacts/files/fabb6d712f7cfc0abd3c772e28d4a39814836edffbbfea15f4b1695e41a3790c",
            "artifacts/lid-code.json",
            "artifacts/lid-shape.json",
            "brand.json",
            "brief.md",
            "dossier.json",
            "instances/arm.json",
            "instances/lid.json",
            "parts/arm.json",
            "parts/base.json",
            "parts/lid.json",
            "requirements/clear-lid.json",
        ],
    },
    Example {
        key: "desk-lamp",
        name: "Desk lamp",
        over: files![
            "desk-lamp",
            "artifacts/arm-code.json",
            "artifacts/arm-shape.json",
            "artifacts/base-code.json",
            "artifacts/base-shape.json",
            "artifacts/files/18afded5857d441b14861571fc6c79020b9e133fae9455012f71ae24257c1434",
            "artifacts/files/2664f386897cc232597ff754cfd28b1b744ebdbf7f3a9bedaeccc24c1ae6faca",
            "artifacts/files/2b7176646c8cbcfc617f9eaffeb59c1fcbb53aee6c2af1276133edb6347da88b",
            "artifacts/files/2d896c6fdb6007b041ef4822d665947a0bf9b7250b813ca290fbd386d57310d1",
            "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
            "artifacts/files/7c938b19d99c39f5a51f9605a8052d77c729037056fe1b309e4f59d95d5eb443",
            "artifacts/files/9ba4c9ab26d201a0b1e9b57557e8dad8a59bb9430c00467697e25679231ec09d",
            "artifacts/files/a379b729a057668dab9f89caf6c195c8e51b73d540494eb80db9819244ca942e",
            "artifacts/files/a4eb9c06e1573a3db5f8190ff967e1a26c156320c8ca41cc8b338cbeac989f51",
            "artifacts/files/b357e3435e2a90f0ab87050746329c4d2ca9003b7508eff546539a067df6d818",
            "artifacts/files/d5702ad3b0748e20f9e21f8656973014a862f6d1949c5666e7821a44099cb175",
            "artifacts/files/db81d67f21f92a02c1bdeff30acb2d40d6d77eb1395f434f788ba3948107c6ee",
            "artifacts/files/dbf1e53b8e6eba440b76642e9d05ed2922df56ffb2ab7e0aa3d5aea3e9edbf3c",
            "artifacts/files/f11fd8cf5c272efe5c2b49e9d3612cbe539869f1970c69aca5d06eb0b3e666a8",
            "artifacts/files/f860b7f3efe48dcd45e2c8e2e26b98a8af0aadffdad281861d5ddf069e736ec7",
            "artifacts/files/ff8e883592df274f564b859573e62cbc36381a0371e42d12a4c187bf0130a491",
            "artifacts/lid-code.json",
            "artifacts/lid-shape.json",
            "brand.json",
            "brief.md",
            "dossier.json",
            "instances/arm.json",
            "instances/lid.json",
            "parts/arm.json",
            "parts/base.json",
            "parts/lid.json",
            "requirements/clear-lid.json",
        ],
    },
    Example {
        key: "rocket",
        name: "Rocket",
        over: files![
            "rocket",
            "artifacts/arm-code.json",
            "artifacts/arm-shape.json",
            "artifacts/base-code.json",
            "artifacts/base-shape.json",
            "artifacts/files/1eeac1651c082179c99aa65acd23770a686da12c4a1ef651abe80df79aa35d5a",
            "artifacts/files/1f3ce67d50bff15257195b86aa3fca5b60fd61b95fea03baed8be50d31ada538",
            "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
            "artifacts/files/3507d6ac16a0c069fdd0d33c258295363de74bb9586f6eddbaa586351e58c929",
            "artifacts/files/40a80fade3f632e8ba49eb8ce6fa4cef244814fc4c2c5fa79883499ff2a90d30",
            "artifacts/files/49252bfeedb4c85084253d0c69f89719be7dc1d28234b82269e69b2d68f00ab3",
            "artifacts/files/594f1b104c9e15cd6432efb1583615c78cca4b6ec39499c5a93dc206aeb33496",
            "artifacts/files/5c61ef44589c5a519356b19d34641cc4340b2baf2767423896177a6a4e197f27",
            "artifacts/files/61ca159de36a67545e3653c54680aec9939916d779b7f25e5e57787215cc2967",
            "artifacts/files/7d171448a40798ff2f11606856509520de6502cc4b279c6c20c03835bd267dd3",
            "artifacts/files/9d480d6214debfe0dc8e9a3be2c5650686a08d3b6185ff50eefd604625d9adb4",
            "artifacts/files/af0e0f7d6fb931fde29c566e4ea73f18afc78a8641db109e25fd12ff22eafbb7",
            "artifacts/files/b3b4c4212d06a47c5647a76c0f56060687cc742442506c080a39b4ac92228ac9",
            "artifacts/files/b938d7dc0bd4b617f43c665840ffbb27b39fc8b0559d5b623b276c5302e7eb9e",
            "artifacts/files/d7ea3a69e25c8773b44bb3832c6273d114b6e525d8be11e2e4377606da3371d0",
            "artifacts/files/ff1fa213ec393b52c5cb34872e53e5541255c8c33f92f4c799a621bc647a47fa",
            "artifacts/lid-code.json",
            "artifacts/lid-shape.json",
            "brand.json",
            "brief.md",
            "dossier.json",
            "instances/arm.json",
            "instances/lid.json",
            "parts/arm.json",
            "parts/base.json",
            "parts/lid.json",
            "requirements/clear-lid.json",
        ],
    },
    Example {
        key: "car-park",
        name: "Car park gate",
        over: files![
            "car-park",
            "artifacts/arm-code.json",
            "artifacts/arm-shape.json",
            "artifacts/base-code.json",
            "artifacts/base-shape.json",
            "artifacts/files/09b738cd6202b20c307f9a9e829c5e2a3b928a2b7a61be150e8ba67d61acf77e",
            "artifacts/files/10da00ead93b12e9125e053d9222f44ee9cbe3372ca1d8393b65d873d73e1c14",
            "artifacts/files/1e5eed3259d0f919800244e013ec2d939d2d56429c22194428c507e59e73c1b1",
            "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
            "artifacts/files/511b59913b09628fd3de9384dd577ba3b08d91378af8c61d5d1ee1057b71816a",
            "artifacts/files/535d99e31ce9f5ba3c53015622171d3e569eaa20d19e015680bcb818f77b6471",
            "artifacts/files/61ca159de36a67545e3653c54680aec9939916d779b7f25e5e57787215cc2967",
            "artifacts/files/61fd9a1640704444ab724b0c24b398a39f31ada05410c0c1fb661d26de9bc72d",
            "artifacts/files/6547e69c5642cce9a511eb4a87f79aab1419d97ac0bbcdca2f95d6da5dc8e8a0",
            "artifacts/files/8ef02f05bd171d2ff6f05686e66be7f05f948d9e4ae15e74f4e4ce9a3371dd80",
            "artifacts/files/94a461290e22255c1f85cd97868d3a1e3a4dd39b46b68e3809906ce52ba17f66",
            "artifacts/files/95a442b0c5df867366f5e40d0a4e53f4a5995fa36b4c5eed78d9711c6978fe4c",
            "artifacts/files/bfb7c4a7036faa22dc92e11d38090133714e2d26a437cc1693f6b1bb0170b83f",
            "artifacts/files/d7ea3a69e25c8773b44bb3832c6273d114b6e525d8be11e2e4377606da3371d0",
            "artifacts/files/e16bde0960f28e56ebe4d466298f3d8057a7ebcacab9360eed9cca71e439ae31",
            "artifacts/files/f25188396c55d497caeb407ddaa63939236b8964eb7a5f4c9fec858061a1b5d3",
            "artifacts/lid-code.json",
            "artifacts/lid-shape.json",
            "brand.json",
            "brief.md",
            "dossier.json",
            "instances/arm.json",
            "instances/lid.json",
            "parts/arm.json",
            "parts/base.json",
            "parts/lid.json",
            "requirements/clear-lid.json",
        ],
    },
    Example {
        key: "flower",
        name: "Flower",
        over: files![
            "flower",
            "artifacts/arm-code.json",
            "artifacts/arm-shape.json",
            "artifacts/base-code.json",
            "artifacts/base-shape.json",
            "artifacts/files/0e04cea3cd767dd37379ed5540e0e8fe6533393eb5a1f64256f0ee85dc78f438",
            "artifacts/files/1e3c04e21deb89fda744235f22f66295812e3c3e5cc02efd78e8f2912f113004",
            "artifacts/files/21e5bfa90a7b7e72c3b978cef7b3741a3ff9ee3393f367f2481a7c49ecb4537b",
            "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
            "artifacts/files/39719971d327dcbfe3986dcb0bc2892aca0abd03fc924a3ce6f4896f5f9ab502",
            "artifacts/files/4451efa6644b9249ef0eb34c91fd1585a0406a1d6fddb145d2f7cb80fa19696f",
            "artifacts/files/47cdf36d9f593b066d6e36754b5064cbb4663f6283cf48e87d6e5605135f444f",
            "artifacts/files/61ca159de36a67545e3653c54680aec9939916d779b7f25e5e57787215cc2967",
            "artifacts/files/8609b56300238771880a11caf68ecd4ab801740f004fe62055e39632edef3944",
            "artifacts/files/8ebc51b84401ddf3e3fd3dbc917c702a649b43a5758355a44f8301d5aefe18c6",
            "artifacts/files/95fa3d6669824381be434ab3f46fefffaaeccfcea5eb6a60e122e9e974aea781",
            "artifacts/files/ccb9301f5d7ab2745a7d4d2c90057fcc4d24cf56e9f2f514d5836c4b8e6a99f5",
            "artifacts/files/cd9f35291326c50825e9ba37b8852db15c0ab8d1794c10feb0aefb0270a3e420",
            "artifacts/files/d32debd974250646c8e2edba49abd1e20c0bd6e2d193fa5ea3e6048c7487dab7",
            "artifacts/files/d7ea3a69e25c8773b44bb3832c6273d114b6e525d8be11e2e4377606da3371d0",
            "artifacts/files/dc5d8a27800868102523bb6af285a8ffc5f6ace5924457cebd20deaa9015a1f3",
            "artifacts/lid-code.json",
            "artifacts/lid-shape.json",
            "brand.json",
            "brief.md",
            "dossier.json",
            "instances/arm.json",
            "instances/lid.json",
            "parts/arm.json",
            "parts/base.json",
            "parts/lid.json",
            "requirements/clear-lid.json",
        ],
    },
];

pub const FILES: Embedded = files![
    "desk-arm",
    "artifacts/arm-code.json",
    "artifacts/arm-shape.json",
    "artifacts/base-code.json",
    "artifacts/base-shape.json",
    "artifacts/board-code.json",
    "artifacts/board-shape.json",
    "artifacts/button-code.json",
    "artifacts/button-shape.json",
    "artifacts/files/001d45f627af79b4b11cad57dd69dd6af7743514aa1e71ca8d2fe51e7ec32fec",
    "artifacts/files/0db7960659dd37f053d7eea4620f242117036e266a48d06bb9867fbc5b32b2b2",
    "artifacts/files/13fa6d08092ea572d2294eccfde65fce80127d0738fdd31286f1de58cedeac34",
    "artifacts/files/277a14009cce9004d98eb0176af01f072ed9a5709949404f06bc9e7c00abf6e3",
    "artifacts/files/2f0fd78a91263ee7352df687964d366f9e7323d54cb0412cb1c1d73afeb5bcf1",
    "artifacts/files/30c7c6722677b4fc43d38782a2de33c5007f241a35583269e1d0e9c34750984b",
    "artifacts/files/31c506fa3110978b29353e8de2e4d886a7f50a7cdc567ddb6196bae0eba0bed4",
    "artifacts/files/31e1154bf808b2ab25d7eeb44f9cdca516e1ff1135517bfd0b15c9b01a63fa99",
    "artifacts/files/38c273c74f779ae491e36917f1478ec8a9bd70108ef081407832025c8f7e091e",
    "artifacts/files/39db4b5a466d97209f35fdb5af7660ec203a44e271049e3a95bc17dda76f4154",
    "artifacts/files/3a4b685327840f1954b46130f24c59cff781ac33de932efb75430d91a80990d6",
    "artifacts/files/4517ac714aae05ab88c2a598d83e601090e300c114bed11d04553097226bf71d",
    "artifacts/files/4c7b277164a65bd64b5b7b3dd44d5c7fe687e7b91ba642d1bb8083faff52c648",
    "artifacts/files/53f98ba85eef43c26fef183d49ce5d49a110f416c78e5db30c926fbf0989f6fb",
    "artifacts/files/582a377b9463f422bcc34053b9fa49190b39f24639743978a267b4a81abe577b",
    "artifacts/files/69dfeb2ca3f7e807cbd9278e4567ac1046c3de4a7422965daea518f8a708667c",
    "artifacts/files/6d08b4af868b57cf4ead18cc5c3f6d3669aabea04d5dd9ade7a2f01ce8d13628",
    "artifacts/files/6e8079c40a58ed1cae1733b1c003783498062e42c417bd3c097f436920788926",
    "artifacts/files/6ec6d08f1c0c051934820f15e391648f24e465765ff4c49ae9a2ce5a9412e8a4",
    "artifacts/files/713f5281f3b5ebf069888852b00107edd25f383a3d12437815b388e220086883",
    "artifacts/files/78602d41f173e5d80459580b2370d52947a70d8906a6ec1b9a9dd47b3faaff4b",
    "artifacts/files/7b4b67213a2937a14f76220695bbaa256e60cde5800098ffa89abf79bb972ba1",
    "artifacts/files/8167415f68e62973c3d1fd35ce048e2ce19bf593f163a9a14391fde2a63f7f2d",
    "artifacts/files/81fd8c27e7a3bdd150c5f0a05b8a0ce3c75e9bffe99b60f64598d47039ff6137",
    "artifacts/files/821fb21e4589aef656f1a5da42815e5aa324b436c4fe4958a4493ff6b98b523b",
    "artifacts/files/87d6651a7149d8b6a8469a1e59c6b7ae37c20eb26b438c8df4c95697edc891c0",
    "artifacts/files/892f84925e942a7b97cb93d8c2b62c10a780ffe5fdc4592d7f7c2ed09f4a3a97",
    "artifacts/files/99f0eb2741590619b9b0beb99af4e372813e50b4578cedd5bc5e7e3144c25424",
    "artifacts/files/9eb974ff0a4717e175074a5c14d5efb6a4a48a7d0a29dcbf5144739453b312a1",
    "artifacts/files/a14edd8fc97f28bdf72087098514b3ff7a55e492c8aab482d30bfd6009e5783e",
    "artifacts/files/a66125cad23c3f4b23929dc2dbe64013d91d24d60d66a25215735e14bbb8bdfe",
    "artifacts/files/c319b2d67a75bca7f2a43794dc2f783e9f3c378465683a5071f8e7cd6f3e78bd",
    "artifacts/files/d5029a46a3d6d93bacfdc1f3d59cc84a4bf3db0e65e33a6e24bdcb09f3fa410a",
    "artifacts/files/d5584395a1da5b55371aa11e0bd0212d9b88e5599ed0a8390ef24a2e7c86ac9e",
    "artifacts/files/db21475429a90b7d39b5f1fc6875f33539a0012c0d19c307f822e2b3f6dc178e",
    "artifacts/files/dfabc2376fdc03dc43c341bdf8d7c9d3ec8e01418538af8c1712a8705b4cddb1",
    "artifacts/files/e1c85b2788aa864e8d95fc5ecd0513972d68abf49ff319a34632f5ae3fb2f3b6",
    "artifacts/files/e5d8b103d7f3616fba40f00a88d81a54af116217c3f0b92f51fe543d0a3f25ba",
    "artifacts/files/ec21605db652820e149d6912bc933def66aeac9579e0605898e82ff61f6836bb",
    "artifacts/files/f0f810b1bcf0494e23d1a116b9465cd783b092af36e51fc3d265bc33dba12e08",
    "artifacts/files/f7df4d4d550e0f4c993d323f7d031add8b9a257f4cbafbe27eae61f5c47e91f8",
    "artifacts/files/f998a3353fdce0be51a233b1931e59ff472e17aeea6149feaf1230faf250c002",
    "artifacts/files/faefa8cbde057be17a87ecc11f6df71311754368db8d8742ba89cd17058df52f",
    "artifacts/firmware.json",
    "artifacts/lid-code.json",
    "artifacts/lid-shape.json",
    "artifacts/light-code.json",
    "artifacts/light-shape.json",
    "artifacts/resistor-code.json",
    "artifacts/resistor-shape.json",
    "artifacts/servo-code.json",
    "artifacts/servo-shape.json",
    "artifacts/sketch.json",
    "brand.json",
    "brief.md",
    "dossier.json",
    "friction/al-on-pla.json",
    "instances/arm.json",
    "instances/base.json",
    "instances/board.json",
    "instances/button.json",
    "instances/lid.json",
    "instances/light.json",
    "instances/resistor.json",
    "instances/shoulder.json",
    "joints/board-on-base.json",
    "joints/button-on-base.json",
    "joints/lid-on-base.json",
    "joints/light-on-base.json",
    "joints/resistor-on-base.json",
    "joints/servo-in-base.json",
    "joints/shoulder-turn.json",
    "materials/al-6061.json",
    "materials/pla.json",
    "openform.json",
    "parts/arm.json",
    "parts/base.json",
    "parts/board.json",
    "parts/button.json",
    "parts/lid.json",
    "parts/light.json",
    "parts/resistor.json",
    "parts/servo.json",
    "requirements/clear-lid.json",
    "simulations/press.json",
    "wires/button-ground.json",
    "wires/button-signal.json",
    "wires/light-ground.json",
    "wires/light-power.json",
    "wires/light-resistor.json",
    "wires/servo-ground.json",
    "wires/servo-power.json",
    "wires/servo-signal.json",
];

/// Where the contents of results are.
const CONTENTS: &str = "artifacts/files/";

impl Example {
    pub fn find(key: Option<&str>) -> Result<&'static Self, ProjectError> {
        let Some(key) = key else { return Ok(&ALL[0]) };
        let found = ALL.iter().find(|example| example.key == key);
        found.ok_or_else(|| ProjectError::Invalid(format!("there is no example \"{key}\"")))
    }

    fn files(&self) -> BTreeMap<&'static str, &'static [u8]> {
        FILES.iter().chain(self.over).copied().collect()
    }

    /// A new project like this example, with an id of its own.
    pub fn project(&self, name: &str, now: jiff::Timestamp) -> Result<Project, ProjectError> {
        let files = self.files().into_iter();
        let records = files.filter(|(path, _)| !path.starts_with(CONTENTS));
        let records: Files = records
            .map(|(path, bytes)| (path.into(), bytes.to_vec()))
            .collect();
        let mut project = folder::decode_each(&records)?;
        let fresh = folder::new_project(name, now).manifest;
        project.manifest.id = fresh.id;
        project.manifest.name = fresh.name;
        project.manifest.created_at = fresh.created_at;
        Ok(project)
    }

    /// What its results hold, by path. What only the desk arm's results hold is left out.
    pub fn contents(&self) -> impl Iterator<Item = (&'static str, &'static [u8])> {
        let files = self.files();
        let records = files.iter().filter(|(path, _)| !path.starts_with(CONTENTS));
        let records: String = records
            .map(|(_, bytes)| String::from_utf8_lossy(bytes))
            .collect();
        files.into_iter().filter(move |(path, _)| {
            path.strip_prefix(CONTENTS)
                .is_some_and(|hash| records.contains(hash))
        })
    }
}

/// Whether a folder holds nothing but what a copy left that was cut short, or nothing
/// at all. A copy may be put there without the user losing a byte. What cannot be read
/// was not left by one.
fn was_cut_short(example: &Example, place: &Path) -> bool {
    let only = |folder: &str, known: &[&str]| {
        folder::names(place, folder).is_ok_and(|names| {
            let mut names = names.iter();
            names.all(|name| known.contains(&&**name))
        })
    };
    // Each is written from its beginning, so half of it can be there.
    let is_ours = |name: String| {
        let path = format!("{CONTENTS}{name}");
        let whole = match &*name {
            ".gitattributes" => Some(folder::NO_NEW_LINES),
            _ => example
                .contents()
                .find(|(known, _)| *known == path)
                .map(|c| c.1),
        };
        let found = folder::read_file(place, &path).ok().flatten();
        whole.is_some_and(|whole| found.is_some_and(|found| whole.starts_with(&found)))
    };
    only("", &[PRIVATE, "artifacts"])
        && only("artifacts", &["files"])
        && folder::names(place, CONTENTS.trim_end_matches('/'))
            .is_ok_and(|names| names.into_iter().all(is_ours))
}

/// The first free place for a copy in `parent`, and its name. A folder that only holds
/// what a copy left that was cut short is free as well.
pub fn free_place(
    example: &Example,
    parent: &Path,
    after: u32,
) -> Result<(u32, PathBuf, String), ProjectError> {
    for n in after + 1..=MOST {
        let name = match n {
            1 => example.name.to_owned(),
            n => format!("{} {n}", example.name),
        };
        let place = parent.join(&name);
        let is_free = match place.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
            Err(e) => return Err(e).at(&place),
            Ok(found) => found.is_dir() && was_cut_short(example, &place),
        };
        if is_free {
            return Ok((n, place, name));
        }
    }
    Err(ProjectError::Invalid(format!(
        "there are {MOST} copies of the example in {} already. Open one of them, or remove some",
        parent.display()
    )))
}
