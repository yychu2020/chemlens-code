// Server-only, exact-PDF recovery for an already owned failed upload. No PDF or private record identifiers.
export const verifiedRecoveries={
  "f22dbd6a7eeec5aaa8c7e4c3f01f22eecab3753512581d3bd008b4d43441dc0b": {
    "provider": "zhipu",
    "model": "glm-4.6v",
    "analysis": {
      "metadata": {
        "titleZh": "甲烷部分氧化制合成气过程中Ni/Al₂O₃上活性基元的原位生成",
        "shortTitle": "原位镍氧活性基元促进甲烷部分氧化",
        "englishTitle": "In situ generation of active motifs on Ni/Al2O3 during partial oxidation of methane to syngas",
        "authors": [
          "Yuanlong Tan",
          "Qiao Zhao",
          "Chen Liang",
          "Chaobin Zeng",
          "Hongwen Guo",
          "Fengyuan Liu",
          "Guang Xian Pei",
          "James Hayward",
          "Jingyuan Ma",
          "Han Zhao",
          "Xiao Yan Liu",
          "Wei Liu",
          "Tao Yang",
          "Aiqin Wang",
          "Graham J. Hutchings",
          "Tao Zhang"
        ],
        "journal": "Nature Catalysis",
        "year": "2026",
        "volume": "9",
        "issue": "",
        "pages": "848–857",
        "doi": "10.1038/s41929-026-01580-1",
        "url": "https://doi.org/10.1038/s41929-026-01580-1"
      },
      "researchFields": [
        "表面催化",
        "甲烷转化",
        "原位表征",
        "热催化"
      ],
      "insight": {
        "strengthTypes": [
          "机制证据",
          "技术创新",
          "科学构想"
        ],
        "highlight": "用操作态光谱、原子分辨显微与DFT相互印证，将甲烷部分氧化的活性解释从预存金属Ni转向反应中生成的Ni–O局部基元。",
        "reasoning": "在0.8 wt% Ni/Al₂O₃-ME和650 °C条件下，作者报告92.0%甲烷转化率及87.0%的CO/H₂选择性。操作态证据显示Ni氧化为NiO，显微观察结合DFT支持[Ni₁O₁Ni₄]参与活化；模型中首个C–H断裂自由能垒为12.5 kcal/mol，低于Ni(111)的15.7及纯NiO(100)的38.5 kcal/mol。多种证据的互补性是其突出之处，不能由此推广为所有工况下唯一活性位。",
        "evidencePages": [
          1,
          2,
          4,
          6
        ],
        "caveat": "原位表征中ETEM的低压环境（2 mbar）与实际反应条件（1 atm）存在差异，可能影响氧化过程；DFT计算未考虑载体Al2O3的影响，实际催化体系中载体与活性位的相互作用可能改变活性",
        "scientificQuestion": "针对低负载Ni/Al₂O₃上甲烷部分氧化活性相如何随反应条件动态生成的科学问题，揭示Ni氧化重构及Ni–O局部配位对首个C–H键活化与合成气生成的作用。",
        "assessmentSource": "AI研读判断，非作者原话；待人工核对。"
      },
      "summary": {
        "researchQuestion": "传统观点认为Ni基催化剂中金属Ni纳米颗粒是甲烷部分氧化制合成气（POM）的活性相，且需高负载（>10 wt%）。本研究旨在探究低负载Ni/Al2O3催化剂在POM中的真实活性相及形成机制，回答高负载金属Ni是否为高效POM的必需条件",
        "mainFindings": [
          "0.8 wt% Ni/Al2O3-ME催化剂在650°C下实现92.0% CH4转化率和87.0% CO/H2选择性，H2/CO比稳定为2.0，性能显著优于相同负载的浸渍法制备催化剂（Ni/Al2O3-IMP，仅12.5%转化率且产物为CO2）",
          "原位XPS、XAS及ETEM证实，反应中金属Ni纳米颗粒被快速氧化为NiO，稳态下无金属Ni存在，但预氧化NiO无POM活性",
          "AC-ESTEM直接观察到NiO表面形成[Ni1O1Ni4]基团（单个Ni原子位于桥氧上，周围环绕四个Ni原子），该结构为原位生成且与催化活性相关",
          "DFT计算表明，[Ni1O1Ni4]基团使C-H活化能垒降至12.5 kcal/mol，低于金属Ni(111)的15.7 kcal/mol和纯NiO(100)的38.5 kcal/mol，是POM的高效活性位点",
          "交替还原-氧化实验显示，氧化处理导致催化剂失活，再次还原后活性恢复，证明活性相为反应中形成的特定结构而非预存相"
        ],
        "novelty": "结合操作态表征、原子分辨显微和表面DFT，将反应中生成的Ni–O局部基元与低负载Ni催化剂的甲烷活化关联起来；结论限定于本文材料与工况。",
        "limitations": [
          "原位ETEM实验在低压（2 mbar）下进行，与实际反应条件（1 atm）存在差异，可能影响氧化过程和活性位形成",
          "DFT计算未考虑Al2O3载体与活性位的相互作用，实际催化体系中载体可能影响活性位结构和性能",
          "活性位[Ni1O1Ni4]的稳定性在长时间反应中的变化未充分研究，需进一步验证其长期稳定性"
        ]
      },
      "computationalSteps": [
        {
          "title": "模型构建",
          "software": "VASP",
          "parameters": "周期性自洽DFT计算，使用Perdew–Burke–Ernzerhof (PBE)泛函，D3(BJ)色散校正，平面波截断能400 eV，Gamma点k点采样",
          "evidencePage": 8,
          "evidenceText": "采用VASP进行周期性DFT计算，表面模型为4×4超胞周期性 slab，包含六层原子，Ni(111)和NiO(100)表面分别由六层原子构成，底部两层固定，顶部四层及吸附质完全弛豫",
          "description": "构建Ni(111)和NiO(100)表面模型，用于模拟甲烷在金属Ni和NiO表面的解离过程"
        },
        {
          "title": "几何优化",
          "software": "VASP",
          "parameters": "自旋极化计算，NiO体系采用DFT+U方法（U_eff=5.4 eV），收敛标准：电子结构1×10^-7 eV，几何优化0.03 eV/Å",
          "evidencePage": 8,
          "evidenceText": "所有计算均采用自旋极化，NiO体系应用DFT+U方法（U_eff=5.4 eV）以描述NiO的电子结构，几何优化收敛标准为电子结构1×10^-7 eV和力0.03 eV/Å",
          "description": "对表面模型进行几何优化，确定稳定构型，考虑Ni原子的磁性和NiO的反铁磁性"
        },
        {
          "title": "反应路径搜索",
          "software": "VASP",
          "parameters": "使用 climbing image nudged elastic band (CI-NEB) 方法定位过渡态，频率分析确认单一虚频",
          "evidencePage": 8,
          "evidenceText": "采用CI-NEB方法搜索甲烷解离的过渡态，通过频率分析确认过渡态存在单一虚频，确保路径正确性",
          "description": "搜索甲烷在[Ni1O1Ni4]基团、金属Ni(111)和纯NiO(100)表面的C-H键解离路径，计算能垒"
        },
        {
          "title": "热力学修正",
          "software": "VASP",
          "parameters": "在923.15 K（650°C）下计算Gibbs自由能修正，仅考虑吸附质的振动贡献（ slab原子固定）；数值二阶有限差分的位移步长为0.015 Å。",
          "evidencePage": 8,
          "evidenceText": "在650°C（923.15 K）下计算Gibbs自由能修正，仅考虑吸附质（CH4、CH3、H）的振动贡献，slab原子固定以简化计算",
          "description": "对反应路径中的初始态、过渡态和终态进行热力学修正，得到自由能垒"
        },
        {
          "title": "电子结构分析",
          "software": "VASP",
          "parameters": "Bader电荷分析；自旋极化计算的局部磁矩，用于表征[Ni₁O₁Ni₄]中Ni₁的有效电荷与自旋。",
          "evidencePage": 8,
          "evidenceText": "主文第8页计算方法说明采用Bader电荷与局部磁矩表征活性基元；具体Ni₁电荷和磁矩数值需对照第6页结果。",
          "description": "分析活性位的电子结构，确定[Ni1O1Ni4]基团的电荷分布和磁性，解释其高活性的原因"
        }
      ],
      "figures": [
        {
          "number": "Fig. 1",
          "page": 2,
          "title": "反应性能与HRTEM图像",
          "category": "催化性能",
          "tags": [
            "折线图",
            "结构模型",
            "显微图"
          ],
          "caption": "展示Ni/Al2O3-ME和Ni/Al2O3-IMP催化剂的CH4转化率随时间变化及反应前后HRTEM图像",
          "captionZh": "a, Ni/Al2O3-ME和Ni/Al2O3-IMP催化剂在POM反应中的CH4转化率随时间变化；b, c, Ni/Al2O3-ME还原态（b）和反应后（c）的HRTEM图像",
          "question": "低负载Ni/Al2O3-ME催化剂为何具有高POM活性，而相同负载的浸渍法催化剂活性低？反应前后Ni物种的形貌变化如何？",
          "reading": "a图显示Ni/Al2O3-ME在650°C下CH4转化率稳定在92.0%，而Ni/Al2O3-IMP仅12.5%且产物为CO2；b图显示还原态Ni/Al2O3-ME中存在金属Ni纳米颗粒（平均直径6.4±1.2 nm），c图显示反应后转化为NiO（平均直径9.5±1.8 nm）",
          "finding": "Ni/Al2O3-ME催化剂的高活性源于反应中形成的特定NiO结构，而浸渍法催化剂因形成NiAl2O4尖晶石结构而失活；反应后金属Ni氧化为NiO，但活性位为原位生成的[Ni1O1Ni4]基团",
          "limits": "HRTEM图像仅展示局部区域，需结合原位表征确认整体结构变化；转化率数据基于特定反应条件（650°C，GHSV 30,000 ml h^-1 gcat^-1）",
          "method": "固定床反应器测试催化性能，HRTEM分析催化剂形貌",
          "bbox": {
            "x": 0.06,
            "y": 0.05,
            "width": 0.88,
            "height": 0.2017881661107359
          },
          "geometryVerified": "source"
        },
        {
          "number": "Fig. 2",
          "page": 3,
          "title": "原位XPS与XAS表征Ni价态与结构演化",
          "category": "原位表征",
          "tags": [
            "拟合对比",
            "光谱图",
            "折线图"
          ],
          "caption": "展示Ni/Al2O3-ME催化剂在还原和反应过程中的准原位XPS及原位XANES/EXAFS结果",
          "captionZh": "a, Ni/Al2O3-ME催化剂的准原位XPS结果；b, c, 还原和反应过程中的连续XANES变化；d, 还原和反应态的归一化XANES；e, f, k^2加权χ(k)及傅里叶变换EXAFS数据及拟合",
          "question": "反应过程中Ni的价态和结构如何变化？金属Ni是否为稳态活性相？",
          "reading": "a图显示还原后出现金属Ni（852.1 eV），反应后完全氧化为Ni^2+（855.9 eV）；b, c图显示还原过程中Ni逐渐还原，反应中快速氧化；d图显示反应态XANES与NiO一致；e, f图显示还原态存在Ni-Ni配位（CN=9.2），反应态为Ni-O配位（CN=6.1）",
          "finding": "反应中金属Ni快速氧化为NiO，稳态下无金属Ni存在，但预氧化NiO无活性，表明活性相为原位生成的特定结构",
          "limits": "XPS为表面敏感技术，可能无法检测体相变化；XAS拟合存在一定不确定性，需结合其他表征验证",
          "method": "准原位XPS和原位XAS（XANES/EXAFS）表征Ni的价态和局部结构",
          "bbox": {
            "x": 0.06,
            "y": 0.05,
            "width": 0.88,
            "height": 0.6459227397094929
          },
          "geometryVerified": "source"
        },
        {
          "number": "Fig. 3",
          "page": 4,
          "title": "不同预处理阶段的催化性能与HRTEM图像",
          "category": "催化性能",
          "tags": [
            "折线图",
            "结构模型",
            "显微图"
          ],
          "caption": "展示交替还原-氧化-还原处理对Ni/Al2O3-ME催化剂POM活性的影响及对应HRTEM图像",
          "captionZh": "a, 不同预处理（还原、氧化、再还原）后的CH4转化率；b, c, 对应阶段的HRTEM图像及FFT分析",
          "question": "氧化处理是否导致催化剂失活？再还原是否能恢复活性？活性相是否为原位生成？",
          "reading": "a图显示还原态催化剂活性高（区域I），氧化后失活（区域II），再还原后活性恢复（区域III）；b, c图显示氧化后为NiO结构，再还原后恢复金属Ni结构",
          "finding": "氧化处理破坏活性相，导致失活；再还原后活性恢复，证明活性相为反应中形成的特定结构，而非预存相",
          "limits": "氧化处理时间较短（5 min），可能未完全氧化；HRTEM图像仅展示局部区域，需结合其他表征确认整体结构",
          "method": "固定床反应器测试催化性能，HRTEM分析催化剂形貌",
          "bbox": {
            "x": 0.06,
            "y": 0.05,
            "width": 0.88,
            "height": 0.4044159547457625
          },
          "geometryVerified": "source"
        },
        {
          "number": "Fig. 4",
          "page": 5,
          "title": "原位ETEM与AC-ESTEM观察Ni结构演化",
          "category": "原位表征",
          "tags": [
            "显微图",
            "结构模型",
            "时间序列"
          ],
          "caption": "展示ETEM中Ni纳米颗粒在模拟POM条件下的形貌变化及AC-ESTEM中NiO表面的原子重构",
          "captionZh": "a, ETEM中Ni纳米颗粒在POM条件下的形貌变化；b, AC-ESTEM中NiO表面的ABF/HAADF图像及[Ni1O1Ni4]基团结构",
          "question": "反应中Ni纳米颗粒如何演化？NiO表面是否形成特定活性结构？",
          "reading": "a图显示引入POM气体后，Ni纳米颗粒快速氧化为NiO，形貌从光滑变为粗糙；b图显示NiO表面形成单个Ni原子位于桥氧上，周围环绕四个Ni原子的[Ni1O1Ni4]基团",
          "finding": "反应中Ni纳米颗粒氧化为NiO，表面形成[Ni1O1Ni4]基团，该结构为原位生成且与催化活性相关",
          "limits": "ETEM实验在低压（2 mbar）下进行，与实际反应条件（1 atm）存在差异；AC-ESTEM图像可能受电子束影响，需结合DFT验证结构",
          "method": "环境透射电镜（ETEM）和球差校正扫描透射电镜（AC-ESTEM）原位观察催化剂结构演化",
          "bbox": {
            "x": 0.06,
            "y": 0.05,
            "width": 0.88,
            "height": 0.3741301344876257
          },
          "geometryVerified": "source"
        },
        {
          "number": "Fig. 5",
          "page": 6,
          "title": "DFT计算Ni活性结构的甲烷C-H活化能垒",
          "category": "反应机理",
          "tags": [
            "能量图",
            "能垒图",
            "结构模型"
          ],
          "caption": "展示不同Ni活性结构的甲烷C-H活化能垒及优化构型",
          "captionZh": "a, [Ni1/NiO(100)]模型的优化结构及过渡态；b, 不同模型的甲烷吸附结构；c, 九种模型的C-H活化能垒比较",
          "question": "[Ni1O1Ni4]基团为何具有高活性？其C-H活化能垒与其他结构相比如何？",
          "reading": "a图显示[Ni1/NiO(100)]模型中CH4解离的过渡态结构；b图展示不同模型（如[Ni1O1Ni4]、Ni1/NiOOv、Ni1^2+/NiO等）的甲烷吸附构型；c图显示[Ni1/NiO(100)]模型的能垒最低（12.5 kcal/mol），低于金属Ni(111)（15.7 kcal/mol）和纯NiO(100)（38.5 kcal/mol）",
          "finding": "[Ni1O1Ni4]基团使C-H活化能垒显著降低，是POM的高效活性位点；其他结构（如氧空位、Ni簇）的能垒更高，活性更低",
          "limits": "DFT计算未考虑载体Al2O3的影响，实际催化体系中载体可能改变活性位结构和性能；能垒计算基于特定泛函和参数，可能存在不确定性",
          "method": "密度泛函理论（DFT）计算甲烷在[Ni1O1Ni4]基团、金属Ni和纯NiO表面的C-H活化能垒",
          "bbox": {
            "x": 0.06,
            "y": 0.05,
            "width": 0.88,
            "height": 0.4864954436984958
          },
          "geometryVerified": "source"
        }
      ],
      "ideas": [
        "设计低负载Ni催化剂时，可通过调控制备方法（如微乳液法）促进[Ni1O1Ni4]基团的原位生成，提高POM效率",
        "研究[Ni1O1Ni4]基团在其他氧化还原反应（如CO氧化、氨合成）中的活性，拓展其应用范围",
        "结合机器学习预测不同NiO表面结构对POM活性的影响，加速新型催化剂设计"
      ],
      "warnings": [
        "原位ETEM实验在低压（2 mbar）下进行，与实际反应条件（1 atm）存在差异，可能影响氧化过程和活性位形成",
        "DFT计算未考虑Al2O3载体与活性位的相互作用，实际催化体系中载体可能影响活性位结构和性能",
        "活性位[Ni1O1Ni4]的稳定性在长时间反应中的变化未充分研究，需进一步验证其长期稳定性",
        "部分表征数据（如XAS拟合）存在一定不确定性，需结合多种技术交叉验证",
        "服务器恢复时对照原PDF核实来源、5张主图及第8页计算方法；原文件名的NC有误，正式期刊为Nature Catalysis。"
      ],
      "studyType": "实验"
    }
  }
};
