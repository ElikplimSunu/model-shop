// Builds a drawing's numbers as native Revit elements: levels, grid lines, walls, floors, doors, windows and rooms.
// It reads the .json file that Model Shop saves, inside the open project, and sends nothing anywhere.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Architecture;
using Autodesk.Revit.DB.Structure;
using Autodesk.Revit.UI;

namespace ModelShop;

// The file's own words, in metres (lib/building.ts says what each one means).
public record Paper(double[] At, double Scale, double Turn = 0);
public record Sheet(int Page, string? Name, Paper Paper);
public record Opening(int Wall, double At, double Width, double Height, double? Sill, string? Kind, string? Tag, string? Door, string? Hinge, string? Opens)
{
    public bool IsDoor => Kind == "door" || (Kind is null && Sill is null);
}
public record Label(string Name, string? Number, double[] At);
public record Curve2(int Wall, double Bow);
public record Floor2(string Name, double Height, double[][] Outline, double[]? Sides, JsonElement[][]? Walls, Curve2[]? Curves, Opening[]? Openings, Label[]? Rooms, Sheet? Sheet);
public record GridLine(string Name, double? X, double? Y);
public record Building(string Name, double WallThickness, double? Slab, double? Base, Floor2[] Levels, GridLine[]? Grids, JsonElement? Roof)
{
    static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web) { NumberHandling = JsonNumberHandling.Strict };
    public static Building Read(string file)
    {
        Building? b;
        try { b = JsonSerializer.Deserialize<Building>(File.ReadAllText(file), Web); }
        catch (JsonException) { b = null; }
        return b is { Levels.Length: > 0, WallThickness: > 0 } ? b : throw new InvalidDataException("This is not a building saved by Model Shop. In Model Shop, open the building and choose Revit add-in .json under Download for.");
    }
}

/// <summary>What was made, and what could not be.</summary>
public class Built
{
    public int Levels, Grids, Walls, Floors, Doors, Windows, Rooms;
    public List<string> Left { get; } = new();
    public override string ToString() => string.Join(", ", new[] { (Levels, "level"), (Grids, "grid line"), (Walls, "wall"), (Floors, "floor"), (Doors, "door"), (Windows, "window"), (Rooms, "room") }
        .Where(p => p.Item1 > 0).Select(p => $"{p.Item1} {p.Item2}{(p.Item1 == 1 ? "" : "s")}")) + ".";
}

public class Builder(Document doc, Building b)
{
    readonly Built done = new();
    static double Ft(double metres) => UnitUtils.ConvertToInternalUnits(metres, UnitTypeId.Meters);
    static string Mm(double metres) => $"{Math.Round(metres * 1000)}";
    static XYZ At(double x, double y) => new(Ft(x), Ft(y), 0);

    public Built Build()
    {
        using var all = new TransactionGroup(doc, "Model Shop: build from a drawing"); // one step to undo
        all.Start();
        double floor = b.Base ?? 0, slab = b.Slab ?? 0.2;
        Step("grid lines", Grids);
        foreach (var lv in b.Levels)
        {
            Level level = null!;
            Step(lv.Name, () => level = NewLevel(lv.Name, floor));
            Wall?[] walls = [];
            Step(lv.Name, () => { walls = Walls(lv, level); Slab(lv, level, slab, $"{lv.Name} floor"); });
            Step(lv.Name, () => Openings(lv, level, walls));
            Step(lv.Name, () => Rooms(lv, level));
            floor += lv.Height + slab;
        }
        if (b.Roof is null) Step("Roof", () => Slab(b.Levels[^1], NewLevel("Roof", floor), slab, "Roof"));
        else done.Left.Add("The pitched roof: draw it with Revit's own Roof tool, or link the .ifc file for it.");
        all.Assimilate();
        return done;
    }

    void Step(string what, Action act)
    {
        using var t = new Transaction(doc, $"Model Shop: {what}");
        var said = new Quiet();
        t.SetFailureHandlingOptions(t.GetFailureHandlingOptions().SetFailuresPreprocessor(said));
        t.Start();
        act();
        if (t.Commit() != TransactionStatus.Committed) done.Left.Add($"{what}: Revit did not accept this part.");
        done.Left.AddRange(said.Heard.Distinct().Select(s => $"{what}: {s}"));
    }

    /// <summary>Revit's warnings go into the report at the end instead of stopping the work one by one.</summary>
    class Quiet : IFailuresPreprocessor
    {
        public List<string> Heard { get; } = new();
        public FailureProcessingResult PreprocessFailures(FailuresAccessor a)
        {
            foreach (var f in a.GetFailureMessages())
            {
                Heard.Add(f.GetDescriptionText());
                if (f.GetSeverity() == FailureSeverity.Warning) a.DeleteWarning(f);
            }
            return FailureProcessingResult.Continue;
        }
    }

    IEnumerable<T> All<T>() where T : Element => new FilteredElementCollector(doc).OfClass(typeof(T)).Cast<T>();

    string Free<T>(string name) where T : Element
    {
        name = string.Concat(name.Select(c => @"\:{}[]|;<>?`~".Contains(c) || char.IsControl(c) ? ' ' : c)).Trim();
        var taken = All<T>().Select(e => e.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (var i = 1; ; i++) { var n = i == 1 ? name : $"{name} ({i})"; if (!taken.Contains(n)) return n; }
    }

    static readonly BuiltInCategory[] Solid = [BuiltInCategory.OST_Walls, BuiltInCategory.OST_Floors, BuiltInCategory.OST_Roofs, BuiltInCategory.OST_Rooms, BuiltInCategory.OST_Columns, BuiltInCategory.OST_StructuralColumns, BuiltInCategory.OST_StructuralFraming, BuiltInCategory.OST_RvtLinks];
    Queue<Level>? spare;
    /// <summary>The levels a new project comes with. Where something is built already, its levels stay as they are.</summary>
    Queue<Level> Spare => spare ??= new(new FilteredElementCollector(doc).WherePasses(new ElementMulticategoryFilter(Solid)).WhereElementIsNotElementType().Any() ? [] : All<Level>().OrderBy(l => l.Elevation));

    Level NewLevel(string name, double height)
    {
        if (Spare.TryDequeue(out var first))
        {
            foreach (var v in All<ViewPlan>().Where(v => !v.IsTemplate && v.GenLevel?.Id == first.Id && v.Name == first.Name).ToList())
                if (!All<View>().Any(o => o.ViewType == v.ViewType && o.Id != v.Id && o.Name == name)) v.Name = name;
            if (first.Name != name) first.Name = Free<Level>(name);
            first.Elevation = Ft(height);
            done.Levels++;
            return first;
        }
        name = Free<Level>(name); // before it is made: a new level comes with a name of its own, which may be this one
        var l = Level.Create(doc, Ft(height));
        l.Name = name;
        done.Levels++;
        foreach (var kind in new[] { ViewFamily.FloorPlan })
            if (All<ViewFamilyType>().FirstOrDefault(v => v.ViewFamily == kind) is { } t) ViewPlan.Create(doc, t.Id, l.Id);
        return l;
    }

    void Grids()
    {
        var pts = b.Levels.SelectMany(l => l.Outline).ToArray();
        double x0 = pts.Min(p => p[0]) - 2, x1 = pts.Max(p => p[0]) + 2, y0 = pts.Min(p => p[1]) - 2, y1 = pts.Max(p => p[1]) + 2;
        foreach (var g in b.Grids ?? [])
        {
            var line = g.X is { } x ? Line.CreateBound(At(x, y0), At(x, y1)) : g.Y is { } y ? Line.CreateBound(At(x0, y), At(x1, y)) : null;
            if (line is null) continue;
            var name = Free<Grid>(g.Name); // before it is made: Revit calls the grid after A by itself B
            Grid.Create(doc, line).Name = name;
            done.Grids++;
        }
    }

    static CompoundStructure Layer(double thickness) => CompoundStructure.CreateSingleLayerCompoundStructure(MaterialFunctionAssignment.Structure, Ft(thickness), ElementId.InvalidElementId);

    readonly Dictionary<string, WallType> wallTypes = new();
    WallType TypeOf(double thickness, bool outside)
    {
        var name = $"Model Shop {(outside ? "outside" : "inside")} wall {Mm(thickness)} mm";
        if (wallTypes.TryGetValue(name, out var t) || (t = All<WallType>().FirstOrDefault(w => w.Name == name)) is not null) return wallTypes[name] = t;
        var from = All<WallType>().First(w => w.Kind == WallKind.Basic);
        t = (WallType)from.Duplicate(name);
        t.SetCompoundStructure(Layer(thickness));
        t.get_Parameter(BuiltInParameter.FUNCTION_PARAM)?.Set((int)(outside ? WallFunction.Exterior : WallFunction.Interior));
        return wallTypes[name] = t;
    }

    record Line2(double[] A, double[] B, double? Thickness, bool Outside, double Bow);

    static List<Line2> LinesOf(Floor2 lv)
    {
        var n = lv.Outline.Length;
        double BowOf(int i) => lv.Curves?.FirstOrDefault(c => c.Wall == i)?.Bow ?? 0;
        var all = lv.Outline.Select((p, i) => new Line2(p, lv.Outline[(i + 1) % n], lv.Sides?[i], true, BowOf(i))).ToList();
        foreach (var w in lv.Walls ?? [])
            all.Add(new(Pair(w[0]), Pair(w[1]), w.Length > 2 && w[2].ValueKind == JsonValueKind.Number ? w[2].GetDouble() : null, false, BowOf(all.Count)));
        return all;
    }
    static double[] Pair(JsonElement e) => [e[0].GetDouble(), e[1].GetDouble()];

    static Curve? CurveOf(Line2 w)
    {
        XYZ a = At(w.A[0], w.A[1]), z = At(w.B[0], w.B[1]);
        if (a.DistanceTo(z) < 0.003) return null; // shorter than anything Revit can draw
        if (w.Bow == 0) return Line.CreateBound(a, z);
        var u = (z - a).Normalize();
        return Arc.Create(a, z, (a + z) / 2 + new XYZ(-u.Y, u.X, 0) * Ft(w.Bow)); // the middle stands to the left
    }

    Wall?[] Walls(Floor2 lv, Level level)
    {
        return LinesOf(lv).Select((w, i) =>
        {
            if (CurveOf(w) is not { } c) return null;
            var wall = Wall.Create(doc, c, TypeOf(w.Thickness ?? b.WallThickness, w.Outside).Id, level.Id, Ft(lv.Height), 0, false, false);
            Note(wall, lv, (w.A[0] + w.B[0]) / 2, (w.A[1] + w.B[1]) / 2);
            done.Walls++;
            return wall;
        }).ToArray();
    }

    void Slab(Floor2 lv, Level level, double thick, string what)
    {
        var name = $"Model Shop slab {Mm(thick)} mm";
        var type = All<FloorType>().FirstOrDefault(f => f.Name == name);
        if (type is null)
        {
            type = (FloorType)All<FloorType>().First(f => !f.IsFoundationSlab).Duplicate(name);
            var layer = Layer(thick);
            layer.EndCap = EndCapCondition.NoEndCap; // only a wall may have one
            type.SetCompoundStructure(layer);
        }
        var edge = LinesOf(lv).Where(w => w.Outside).Select(CurveOf).Where(c => c is not null).ToList();
        var made = Floor.Create(doc, [CurveLoop.Create(edge)], type.Id, level.Id);
        made.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.Set(what);
        done.Floors++;
    }

    readonly Dictionary<string, FamilySymbol?> sizes = new();
    /// <summary>A door or window type of this size, made from one the project already has, so that the firm's own families are used.</summary>
    FamilySymbol? SizeOf(Opening o)
    {
        var part = o.IsDoor ? BuiltInCategory.OST_Doors : BuiltInCategory.OST_Windows;
        var size = $"{Mm(o.Width)} x {Mm(o.Height)} mm";
        var name = o.Tag is null ? size : $"{o.Tag}, {size}";
        var key = $"{part} {o.Door == "double"} {name}";
        if (sizes.TryGetValue(key, out var s)) return s;
        var stock = new FilteredElementCollector(doc).OfClass(typeof(FamilySymbol)).OfCategory(part).Cast<FamilySymbol>()
            .Where(f => f.Family.FamilyPlacementType == FamilyPlacementType.OneLevelBasedHosted).ToList();
        bool Double(FamilySymbol f) => f.FamilyName.Contains("double", StringComparison.OrdinalIgnoreCase);
        foreach (var from in stock.GroupBy(f => f.Family.Id).Select(g => g.First()).OrderBy(f => Double(f) != (o.Door == "double")).ThenBy(f => f.FamilyName.Contains("fixed", StringComparison.OrdinalIgnoreCase) ? 0 : 1))
        {
            if (o.Door == "double" && !Double(from)) done.Left.Add($"Door {o.Tag ?? size}: a double door, and this project has no double door family. It stands as one leaf of the full width. Load one and choose it for this type.");
            if (stock.FirstOrDefault(f => f.Family.Id == from.Family.Id && f.Name == name) is { } same) return sizes[key] = same;
            var made = (FamilySymbol)from.Duplicate(name);
            if (Set(made, o.IsDoor ? BuiltInParameter.DOOR_WIDTH : BuiltInParameter.WINDOW_WIDTH, o.Width) && Set(made, o.IsDoor ? BuiltInParameter.DOOR_HEIGHT : BuiltInParameter.WINDOW_HEIGHT, o.Height))
            {
                if (o.Tag is not null) made.get_Parameter(BuiltInParameter.WINDOW_TYPE_ID)?.Set(o.Tag); // Type Mark, for doors too
                made.Activate();
                doc.Regenerate(); // or the first one placed cuts no hole in its wall
                return sizes[key] = made;
            }
            doc.Delete(made.Id); // its size cannot be set: try the next family
        }
        return sizes[key] = null;
    }

    static bool Set(FamilySymbol s, BuiltInParameter which, double metres)
    {
        var p = s.get_Parameter(which) ?? s.get_Parameter(which is BuiltInParameter.DOOR_WIDTH or BuiltInParameter.WINDOW_WIDTH ? BuiltInParameter.FAMILY_WIDTH_PARAM : BuiltInParameter.FAMILY_HEIGHT_PARAM);
        return p is { IsReadOnly: false } && p.Set(Ft(metres));
    }

    void Openings(Floor2 lv, Level level, Wall?[] walls)
    {
        var lines = LinesOf(lv);
        foreach (var o in lv.Openings ?? [])
        {
            var what = $"{(o.IsDoor ? "Door" : "Window")} {o.Tag ?? $"in wall {o.Wall + 1}"}, {lv.Name}";
            if (o.Wall >= walls.Length || walls[o.Wall] is not { } wall) { done.Left.Add($"{what}: its wall is missing."); continue; }
            if (SizeOf(o) is not { } size) { done.Left.Add($"{what}: this project has no {(o.IsDoor ? "door" : "window")} family whose size can be set. Load one and run this again."); continue; }
            var curve = ((LocationCurve)wall.Location).Curve; // joins with other walls may have made it longer: measure from the file's own start
            var own = CurveOf(lines[o.Wall])!;
            var at = own.Evaluate(Math.Clamp(Ft(o.At + o.Width / 2) / own.Length, 0, 1), true);
            at = new XYZ(at.X, at.Y, level.ProjectElevation);
            var f = doc.Create.NewFamilyInstance(at, size, wall, level, StructuralType.NonStructural);
            f.get_Parameter(BuiltInParameter.INSTANCE_SILL_HEIGHT_PARAM)?.Set(Ft(o.IsDoor ? 0 : o.Sill ?? 0));
            doc.Regenerate();
            if (o.IsDoor) Swing(f, o, own, at);
            var m = UnitUtils.ConvertFromInternalUnits(at.X, UnitTypeId.Meters);
            Note(f, lv, m, UnitUtils.ConvertFromInternalUnits(at.Y, UnitTypeId.Meters));
            if (o.IsDoor) done.Doors++; else done.Windows++;
        }
    }

    /// <summary>Turns a door so that it opens to the side, and hangs at the jamb, that the drawing shows. What the drawing does not show is left as Revit put it.</summary>
    static void Swing(FamilyInstance f, Opening o, Curve wall, XYZ at)
    {
        var along = wall.ComputeDerivatives(wall.Project(at).Parameter, false).BasisX.Normalize();
        var left = new XYZ(-along.Y, along.X, 0);
        if (o.Opens is { } side && f.CanFlipFacing && (f.FacingOrientation.DotProduct(left) > 0) != (side == "left")) f.flipFacing();
        if (o.Hinge is { } jamb && f.CanFlipHand && (f.HandOrientation.DotProduct(along) > 0) != (jamb == "end")) f.flipHand();
    }

    void Rooms(Floor2 lv, Level level)
    {
        foreach (var r in lv.Rooms ?? [])
        {
            var p = At(r.At[0], r.At[1]);
            var room = doc.Create.NewRoom(level, new UV(p.X, p.Y));
            room.Name = r.Name;
            if (r.Number is not null) room.Number = r.Number;
            room.get_Parameter(BuiltInParameter.ROOM_UPPER_OFFSET)?.Set(Ft(lv.Height));
            Note(room, lv, r.At[0], r.At[1]);
            done.Rooms++;
        }
    }

    /// <summary>Where the part was read, in its Comments: the sheet, and the place on the paper.</summary>
    static void Note(Element e, Floor2 lv, double x, double y)
    {
        if (lv.Sheet is not { } s) return;
        double a = s.Paper.Turn * Math.PI / 180, c = Math.Cos(a), n = Math.Sin(a);
        double left = s.Paper.At[0] + (x * c - y * n) * s.Paper.Scale, top = s.Paper.At[1] - (x * n + y * c) * s.Paper.Scale;
        e.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.Set($"{(s.Name is null ? $"Page {s.Page}" : $"Sheet {s.Name}, page {s.Page}")}: {left:F0} mm from the left, {top:F0} mm from the top");
    }
}

[Transaction(TransactionMode.Manual)]
public class BuildCommand : IExternalCommand
{
    public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
    {
        var doc = data.Application.ActiveUIDocument?.Document;
        if (doc is null || doc.IsFamilyDocument) { message = "Open a project first: the building goes into it."; return Result.Failed; }
        using var pick = new FileOpenDialog("A building from Model Shop (*.json)|*.json") { Title = "Choose the .json file saved by Model Shop" };
        if (pick.Show() != ItemSelectionDialogResult.Confirmed) return Result.Cancelled;
        try
        {
            var made = new Builder(doc, Building.Read(ModelPathUtils.ConvertModelPathToUserVisiblePath(pick.GetSelectedModelPath()))).Build();
            new TaskDialog("Model Shop")
            {
                MainInstruction = "The building is in your project",
                MainContent = made + " One Undo takes it all out again." + (made.Left.Count == 0 ? "" : $"\n\n{made.Left.Count} {(made.Left.Count == 1 ? "thing needs" : "things need")} a look."),
                ExpandedContent = string.Join("\n", made.Left),
            }.Show();
            return Result.Succeeded;
        }
        catch (Exception e) when (e is InvalidDataException or IOException or Autodesk.Revit.Exceptions.ApplicationException) { message = e.Message; return Result.Failed; }
    }
}

public class App : IExternalApplication
{
    public Result OnStartup(UIControlledApplication app)
    {
        var panel = app.CreateRibbonPanel("Model Shop");
        panel.AddItem(new PushButtonData("build", "Build from\na drawing", Assembly.GetExecutingAssembly().Location, typeof(BuildCommand).FullName)
        {
            ToolTip = "Choose a building saved by Model Shop. Its levels, grid lines, walls, floors, doors, windows and rooms are built in this project as native Revit elements.",
        });
#if CHECK
        Check.WhenReady(app);
#endif
        return Result.Succeeded;
    }
    public Result OnShutdown(UIControlledApplication app) => Result.Succeeded;
}
